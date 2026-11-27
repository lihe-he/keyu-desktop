import hashlib
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts' / 'check-stability-evidence.py'
SPEC = importlib.util.spec_from_file_location('stability_evidence', SCRIPT)
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)
VERSION = '0.1.6'
START = {'kind': 'header', 'schemaVersion': 1, 'version': VERSION, 'fixture': False,
         'startedAt': '2026-11-27T00:00:00.000Z', 'sampleIntervalMs': 10000, 'targetMs': 7200000}


def sample(ms, *, cleaned=False):
    lane_rows = []
    for ordinal, platform in enumerate(CHECK.PLATFORMS, 1):
        lane_rows.append({'platform': platform, 'occupied': 1, 'status': 'paused' if cleaned else 'running',
                          'playbackState': 'paused' if cleaned else 'playing', 'task': ordinal, 'chapter': 1,
                          'mediaMs': min(ms, 7_200_000), 'observationAgeMs': 1500,
                          'observedPlaybackMs': min(ms, 7_200_000)})
    return {'kind': 'sample', 'elapsedMs': ms, 'webContents': 1 if cleaned else 4, 'processes': 6,
            'workingSetKiB': 610000, 'lanes': lane_rows}


def event(ms, chapter=1, completion='unknown'):
    return {'kind': 'chapter-ended', 'elapsedMs': ms, 'platform': 'chaoxing', 'task': 1,
            'chapter': chapter, 'platformCompletion': completion}


def recording(samples, reason='user', fixture=False):
    return [{**START, 'fixture': fixture}, *samples,
            {'kind': 'end', 'elapsedMs': samples[-1]['elapsedMs'], 'reason': reason,
             'samples': sum(row['kind'] == 'sample' for row in samples)}]


def encode(rows):
    return ('\n'.join(json.dumps(row) for row in rows) + '\n').encode('utf-8')


def inspect(rows, version=VERSION):
    return CHECK.review_recording(BytesIO(encode(rows)), version)


class StabilityEvidence(unittest.TestCase):
    def test_complete_machine_record_still_requires_manual_confirmation(self):
        samples = [sample(ms) for ms in range(0, 7_200_001, 10_000)]
        samples.insert(180, event(1_795_000))
        samples.insert(361, event(3_595_000, 2, 'complete'))
        samples.append(sample(7_207_000, cleaned=True))
        rows = recording(samples)
        result = inspect(rows)
        self.assertEqual(result['status'], 'ready-for-manual-review')
        self.assertTrue(result['humanReviewRequired'])
        self.assertEqual(result['findings'], [])
        self.assertEqual(result['resources']['webContents'], {'first': 4, 'peak': 4, 'last': 1})
        self.assertEqual(result['lanes']['chaoxing']['chapterEndsByPlatformCompletion'], {'complete': 1, 'unknown': 1})
        self.assertEqual(result['sha256'], hashlib.sha256(encode(rows)).hexdigest())

    def test_fixture_partial_and_interrupted_records_report_the_actual_reason(self):
        samples = [sample(0), sample(10_000, cleaned=True)]
        for rows, version, expected in (
            (recording(samples, fixture=True), VERSION, 'fixture-recording'),
            (recording(samples)[:-1], VERSION, 'missing-footer'),
            (recording(samples, reason='suspend'), VERSION, 'recording-interrupted'),
            (recording(samples, reason='quit'), VERSION, 'recording-interrupted'),
            (recording(samples), '0.2.0', 'candidate-version-mismatch'),
        ):
            with self.subTest(expected=expected):
                result = inspect(rows, version)
                self.assertEqual(result['status'], 'needs-evidence')
                self.assertIn({'code': expected}, result['findings'])
                self.assertIn({'code': 'less-than-two-hours-sampled'}, result['findings'])

    def test_two_hours_with_idle_lane_missing_samples_or_no_cleanup_is_not_ready(self):
        samples = [sample(ms) for ms in range(0, 7_200_001, 10_000) if not 2_000_000 <= ms <= 2_040_000]
        for s in samples:
            s['lanes'][1]['observedPlaybackMs'] = s['elapsedMs'] // 1000
            s['lanes'][2]['observedPlaybackMs'] = min(s['elapsedMs'], 3_600_000)
        result = inspect(recording(samples))
        self.assertEqual(result['status'], 'needs-evidence')
        self.assertIn({'code': 'sampling-gap'}, result['findings'])
        self.assertIn({'code': 'low-observed-playback', 'platform': 'icourse'}, result['findings'])
        self.assertIn({'code': 'playback-observation-gap', 'platform': 'zhihuishu'}, result['findings'])
        self.assertIn({'code': 'page-cleanup-not-observed'}, result['findings'])

    def test_rejects_duplicate_chapter_end_and_bad_footer_count(self):
        rows = recording([sample(0), event(1_000), event(2_000), sample(10_000, cleaned=True)])
        with self.assertRaises(CHECK.InvalidRecording) as duplicate:
            inspect(rows)
        self.assertEqual(duplicate.exception.code, 'repeated-or-out-of-order-chapter-end')
        del rows[3]
        rows[-1]['samples'] = 37
        with self.assertRaises(CHECK.InvalidRecording) as invalid:
            inspect(rows)
        self.assertEqual(invalid.exception.code, 'invalid-footer')

    def test_cli_rejects_private_fields_without_echoing_input_or_mutating_the_file(self):
        row = sample(0)
        row['lanes'][0]['accountId'] = 'private-test-string'
        before = encode(recording([row, sample(10_000, cleaned=True)]))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'private-record.jsonl'
            path.write_bytes(before)
            result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(path), '--version', VERSION],
                                    capture_output=True, text=True, check=False)
            self.assertEqual(result.returncode, 2)
            self.assertEqual(json.loads(result.stdout)['findings'], [{'code': 'invalid-lane', 'line': 2}])
            self.assertNotIn('private-', result.stdout + result.stderr)
            self.assertEqual(path.read_bytes(), before)

    def test_rejects_truncated_final_row_and_duplicate_json_keys(self):
        complete = encode(recording([sample(0), sample(1000, cleaned=True)]))
        for raw, expected in ((complete[:-1], 'unterminated-row'),
                              (complete.replace(b'"fixture": false', b'"fixture": true, "fixture": false', 1), 'invalid-json')):
            with self.subTest(expected=expected), self.assertRaises(CHECK.InvalidRecording) as bad:
                CHECK.review_recording(BytesIO(raw), VERSION)
            self.assertEqual(bad.exception.code, expected)


if __name__ == '__main__':
    unittest.main()
