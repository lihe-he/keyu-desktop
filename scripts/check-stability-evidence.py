"""Summarize Keyu stability JSONL for human review. Never certify real courses."""
import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re


PLATFORMS = ('chaoxing', 'icourse', 'zhihuishu')
TARGET_MS = 7_200_000
INTERVAL_MS = 10_000
GAP_MS = 2 * INTERVAL_MS
# Triage sparse playback evidence; this is not a substitute for human continuity checks.
MIN_OBSERVED_MS = TARGET_MS * 95 // 100
MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_LINE_BYTES = 4096
VERSION = re.compile(r'\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?', re.ASCII)
FIELDS = {
    'header': 'kind schemaVersion version fixture startedAt sampleIntervalMs targetMs',
    'sample': 'kind elapsedMs webContents processes workingSetKiB lanes',
    'chapter-ended': 'kind elapsedMs platform task chapter platformCompletion',
    'end': 'kind elapsedMs reason samples',
    'lane': 'platform occupied status playbackState task chapter mediaMs observationAgeMs observedPlaybackMs',
}


class InvalidRecording(Exception):
    def __init__(self, code, line=0):
        self.code = code
        self.line = line


def require(condition, code, line):
    if not condition:
        raise InvalidRecording(code, line)


def integer(value, low=0):
    return type(value) is int and low <= value <= (1 << 53) - 1


def json_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError('duplicate field')
    return obj


def invalid_number(_):
    raise ValueError('not an integer')


def read_recording(file):
    digest = hashlib.sha256()
    size = line = elapsed = 0
    header = footer = None
    samples = []
    ended = {}
    previous_playback = dict.fromkeys(PLATFORMS, 0)
    ordinal_platforms = {}
    endings = {platform: Counter() for platform in PLATFORMS}
    previous_kind = None

    def check_ordinal(task, platform):
        require(ordinal_platforms.setdefault(task, platform) == platform, 'mixed-task-platforms', line)

    while raw := file.readline(MAX_LINE_BYTES + 1):
        line += 1
        size += len(raw)
        require(len(raw) <= MAX_LINE_BYTES and size <= MAX_FILE_BYTES, 'recording-too-large', line)
        require(raw.endswith(b'\n'), 'unterminated-row', line)
        require(footer is None, 'data-after-footer', line)
        digest.update(raw)
        try:
            row = json.loads(raw.decode('utf-8'), object_pairs_hook=json_object,
                             parse_constant=invalid_number, parse_float=invalid_number)
        except (ValueError, RecursionError):
            raise InvalidRecording('invalid-json', line) from None
        require(isinstance(row, dict), 'invalid-row', line)
        kind = row.get('kind')
        require(kind in ('header', 'sample', 'chapter-ended', 'end') and set(row) == set(FIELDS[kind].split()),
                'unexpected-record-fields', line)

        if kind == 'header':
            require(line == 1 and type(row['schemaVersion']) is int and row['schemaVersion'] == 1 and
                    type(row['fixture']) is bool and isinstance(row['version'], str) and len(row['version']) <= 64 and
                    VERSION.fullmatch(row['version']) and row['targetMs'] == TARGET_MS and
                    row['sampleIntervalMs'] == INTERVAL_MS, 'unsupported-header', line)
            try:
                datetime.strptime(row['startedAt'], '%Y-%m-%dT%H:%M:%S.%fZ')
            except (TypeError, ValueError):
                raise InvalidRecording('invalid-start-time', line) from None
            header = row
        else:
            require(header is not None and integer(row['elapsedMs'], elapsed), 'invalid-timeline', line)
            elapsed = row['elapsedMs']

        if kind == 'sample':
            require(all(integer(row[key]) for key in ('webContents', 'processes', 'workingSetKiB')) and
                    isinstance(row['lanes'], list) and len(row['lanes']) == len(PLATFORMS), 'invalid-sample', line)
            lanes = {}
            for lane in row['lanes']:
                require(isinstance(lane, dict) and set(lane) == set(FIELDS['lane'].split()) and
                        lane['platform'] in PLATFORMS and lane['platform'] not in lanes and
                        integer(lane['occupied']), 'invalid-lane', line)
                platform = lane['platform']
                if lane['occupied'] == 1:
                    require(integer(lane['task'], 1) and integer(lane['chapter'], 1) and
                            lane['status'] in ('running', 'paused', 'attention', 'recoverable') and
                            lane['playbackState'] in (None, 'playing', 'paused', 'ended', 'buffering', 'unknown'),
                            'invalid-task-state', line)
                    check_ordinal(lane['task'], platform)
                    age, media = lane['observationAgeMs'], lane['mediaMs']
                    require((age is None and media is None) or (integer(age, -(1 << 53) + 1) and integer(media)),
                            'invalid-media-observation', line)
                else:
                    require(all(lane[key] is None for key in ('task', 'chapter', 'status', 'playbackState',
                                                             'mediaMs', 'observationAgeMs')), 'ambiguous-task-state', line)
                require(integer(lane['observedPlaybackMs'], previous_playback[platform]), 'playback-counter-decreased', line)
                previous_playback[platform] = lane['observedPlaybackMs']
                lanes[platform] = lane
            row['lanes'] = lanes
            samples.append(row)
        elif kind == 'chapter-ended':
            require(samples and row['platform'] in PLATFORMS and integer(row['task'], 1) and
                    integer(row['chapter'], 1) and row['platformCompletion'] in ('complete', 'incomplete', 'unknown'),
                    'invalid-chapter-end', line)
            task, chapter, platform = row['task'], row['chapter'], row['platform']
            check_ordinal(task, platform)
            require(task not in ended or ended[task] + 1 == chapter, 'repeated-or-out-of-order-chapter-end', line)
            ended[task] = chapter
            endings[platform][row['platformCompletion']] += 1
        elif kind == 'end':
            require(previous_kind == 'sample' and integer(row['samples'], 1) and row['samples'] == len(samples) and
                    row['reason'] in ('user', 'limit', 'quit', 'suspend'), 'invalid-footer', line)
            footer = row
        previous_kind = kind

    require(header is not None, 'missing-header', line)
    return header, samples, footer, endings, digest.hexdigest()


def review_recording(file, expected_version):
    header, samples, footer, endings, digest = read_recording(file)
    findings = []

    def flag(condition, code, platform=None):
        if condition:
            findings.append({'code': code, **({'platform': platform} if platform else {})})

    flag(header['version'] != expected_version, 'candidate-version-mismatch')
    flag(header['fixture'], 'fixture-recording')
    flag(footer is None, 'missing-footer')
    flag(footer and footer['reason'] in ('quit', 'suspend'), 'recording-interrupted')
    first_ms = samples[0]['elapsedMs'] if samples else 0
    last_ms = samples[-1]['elapsedMs'] if samples else 0
    covered_ms = last_ms - first_ms
    flag(not samples or first_ms > INTERVAL_MS, 'missing-start-sample')
    flag(covered_ms < TARGET_MS, 'less-than-two-hours-sampled')
    flag(footer and footer['elapsedMs'] - last_ms > INTERVAL_MS, 'missing-end-sample')

    # Check the first full window. Later samples may legitimately show paused lanes during cleanup.
    end_index = next((i + 1 for i, s in enumerate(samples) if s['elapsedMs'] >= first_ms + TARGET_MS), len(samples))
    window = samples[:end_index]
    max_gap = max((b['elapsedMs'] - a['elapsedMs'] for a, b in zip(window, window[1:])), default=0)
    flag(max_gap > GAP_MS, 'sampling-gap')
    flag(any(s['webContents'] > 4 for s in window), 'extra-pages-observed')
    flag(not samples or samples[-1]['webContents'] != 1, 'page-cleanup-not-observed')
    lanes = {}
    for platform in PLATFORMS:
        previous_change = first_ms
        baseline = window[0]['lanes'][platform]['observedPlaybackMs'] if window else 0
        progress = baseline
        longest_gap = active = attention = 0
        for sample in window:
            lane = sample['lanes'][platform]
            longest_gap = max(longest_gap, sample['elapsedMs'] - previous_change)
            if lane['observedPlaybackMs'] > progress:
                progress = lane['observedPlaybackMs']
                previous_change = sample['elapsedMs']
            age = lane['observationAgeMs']
            active += (lane['status'] == 'running' and lane['playbackState'] == 'playing'
                       and age is not None and -1000 <= age <= GAP_MS)
            attention += lane['status'] in ('attention', 'recoverable')
        observed = progress - baseline
        flag(not active or observed == 0, 'no-playback-evidence', platform)
        flag(covered_ms >= TARGET_MS and observed < MIN_OBSERVED_MS, 'low-observed-playback', platform)
        flag(longest_gap > GAP_MS, 'playback-observation-gap', platform)
        flag(attention > 0, 'attention-or-recovery-observed', platform)
        flag(any(s['lanes'][platform]['occupied'] > 1 for s in samples), 'overlapping-tasks', platform)
        flag(any(s['lanes'][platform]['observedPlaybackMs'] > s['elapsedMs'] + INTERVAL_MS for s in samples),
             'implausible-playback-counter', platform)
        lanes[platform] = {'observedPlaybackMs': observed, 'maxGapBetweenAdvancesMs': longest_gap,
                           'playingSamples': active, 'attentionSamples': attention,
                           'chapterEndsByPlatformCompletion': dict(endings[platform])}

    def metrics(key):
        if not samples:
            return None
        return {'first': samples[0][key], 'peak': max(s[key] for s in samples), 'last': samples[-1][key]}

    return {
        'kind': 'stability-evidence-review', 'status': 'needs-evidence' if findings else 'ready-for-manual-review',
        'humanReviewRequired': True, 'sha256': digest, 'version': header['version'], 'fixture': header['fixture'],
        'stopReason': footer['reason'] if footer else None, 'sampleCount': len(samples),
        'sampledElapsedMs': covered_ms, 'maxSampleGapMs': max_gap,
        'lanes': lanes, 'resources': {key: metrics(key) for key in ('webContents', 'processes', 'workingSetKiB')},
        'findings': findings,
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('recording', type=Path, help='local JSONL file produced by the stability recorder')
    cli.add_argument('--version', required=True, help='expected candidate version (for example, 0.1.6)')
    args = cli.parse_args()
    if len(args.version) > 64 or not VERSION.fullmatch(args.version):
        cli.error('expected a version such as 0.1.6')
    try:
        if not args.recording.is_file():
            raise InvalidRecording('not-a-file')
        with args.recording.open('rb') as file:
            result = review_recording(file, args.version)
    except (InvalidRecording, OSError) as error:
        result = {'kind': 'stability-evidence-review', 'status': 'invalid', 'humanReviewRequired': True,
                  'findings': [{'code': error.code, 'line': error.line} if isinstance(error, InvalidRecording)
                               else {'code': 'cannot-read-file'}]}
    print(json.dumps(result, ensure_ascii=True, indent=2))
    return {'ready-for-manual-review': 0, 'needs-evidence': 1, 'invalid': 2}[result['status']]


if __name__ == '__main__':
    raise SystemExit(main())
