"""Check the isolated launcher without executing fixture binaries."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import uuid


PROJECT = Path(__file__).parents[2]
POWERSHELL = shutil.which('powershell.exe')
HARNESS = r'''
$ErrorActionPreference = 'Stop'
function Start-Process {
    param([string]$FilePath, [string]$WorkingDirectory, [string]$ArgumentList)
    @{ file = $FilePath; directory = $WorkingDirectory; argument = $ArgumentList } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $env:KEYU_TEST_LAUNCH -Encoding UTF8
}
if ($env:KEYU_TEST_PROFILE) {
    & "$PSScriptRoot\scripts\start-local-acceptance.ps1" -ProfileId $env:KEYU_TEST_PROFILE
} elseif ($env:KEYU_TEST_COMMAND) {
    Invoke-Expression $env:KEYU_TEST_COMMAND
} else {
    & "$PSScriptRoot\scripts\start-local-acceptance.ps1"
}
'''


@unittest.skipUnless(os.name == 'nt' and POWERSHELL, 'Requires Windows PowerShell')
class LocalAcceptanceLauncher(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="keyu local launcher '")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.temp = self.root / 'app temp'
        self.temp.mkdir()
        self.trace = self.root / 'launch.json'
        self.harness = self.root / 'launch-fixture.ps1'
        self.harness.write_text(HARNESS, encoding='ascii')
        (self.root / 'scripts').mkdir()
        shutil.copyfile(PROJECT / 'scripts/start-local-acceptance.ps1',
                        self.root / 'scripts/start-local-acceptance.ps1')
        (self.root / 'reports').mkdir()
        relative = 'release/candidate-0.1.6-chapter-safety-20261128/win-unpacked'
        self.directory = self.root / relative
        self.executable = self.directory / 'CampusCourseDesktop.exe'
        self.asar = self.directory / 'resources/app.asar'
        self.asar.parent.mkdir(parents=True)
        self.executable.write_bytes(b'portable-executable-fixture')
        self.asar.write_bytes(b'portable-asar-fixture')
        self.report = {
            'schemaVersion': 1, 'candidateKind': 'development-candidate', 'version': '0.1.6', 'candidate': 'chapter-safety-20261128',
            'sourceCommit': 'e23dfdad2d821109f3624c17cc1791939ef34dbf',
            'unpackedDirectory': relative, 'checks': {'packagedIsolatedLaunch': True, 'unitPassed': 363},
            'appAsarSha256': hashlib.sha256(self.asar.read_bytes()).hexdigest(),
            'portableExecutableSha256': hashlib.sha256(self.executable.read_bytes()).hexdigest(),
        }

    def launch(self, profile='', command='', cwd=None):
        (self.root / 'reports/manual-acceptance-candidate.json').write_text(json.dumps(self.report), encoding='utf-8')
        env = {name: value for name, value in os.environ.items() if name.casefold() != 'psmodulepath'}
        env.update(TEMP=str(self.temp), TMP=str(self.temp), KEYU_TEST_LAUNCH=str(self.trace), KEYU_TEST_PROFILE=profile)
        if command:
            env['KEYU_TEST_COMMAND'] = command
        return subprocess.run([POWERSHELL, '-NoProfile', '-NonInteractive', '-File', str(self.harness)],
                              env=env, capture_output=True, text=True, errors='replace', timeout=30,
                              creationflags=subprocess.CREATE_NO_WINDOW, cwd=str(cwd) if cwd else None)

    def assert_launch(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        trace = json.loads(self.trace.read_text(encoding='utf-8-sig'))
        self.assertEqual(Path(trace['file']), self.executable)
        self.assertEqual(Path(trace['directory']), self.directory)
        switch, profile = trace['argument'].split('=', 1)
        self.assertEqual(switch, '--campus-verification-profile')
        self.assertEqual(str(uuid.UUID(profile)), profile)
        self.assertEqual(uuid.UUID(profile).version, 4)
        self.assertIn('ProfileId: ' + profile, result.stdout)
        self.assertIn('Source commit: ' + self.report['sourceCommit'], result.stdout)
        self.assertIn('Unit tests: ' + str(self.report['checks']['unitPassed']), result.stdout)
        return profile

    def test_fresh_launch_passes_only_new_verification_profile(self):
        self.assert_launch(self.launch())

    def test_resume_passes_same_profile_and_preserves_existing_database(self):
        profile = str(uuid.uuid4())
        database = self.temp / 'CampusCourseDesktop-verification' / profile / 'campus.sqlite3'
        database.parent.mkdir(parents=True)
        database.write_bytes(b'test-profile-database')
        result = self.launch(profile)
        self.assertEqual(self.assert_launch(result), profile)
        resume = next(line.removeprefix('Resume: ') for line in result.stdout.splitlines()
                      if line.startswith('Resume: '))
        script_path = (self.root / 'scripts/start-local-acceptance.ps1').resolve()
        script_literal = "'" + str(script_path).replace("'", "''") + "'"
        self.assertEqual(resume, f"& {script_literal} -ProfileId '{profile}'")
        self.assertEqual(self.assert_launch(self.launch(command=resume, cwd=self.temp)), profile)
        self.assertEqual(database.read_bytes(), b'test-profile-database')

    def test_refuses_missing_or_invalid_resume_profile(self):
        for profile in (str(uuid.uuid4()), '..\\CampusCourseDesktop'):
            with self.subTest(profile=profile):
                self.assertNotEqual(self.launch(profile).returncode, 0)
                self.assertFalse(self.trace.exists())

    def test_refuses_candidate_without_source_commit_or_unit_count(self):
        for field, value in (('sourceCommit', 'unknown'), ('checks', {'packagedIsolatedLaunch': True}),
                             ('checks', {'packagedIsolatedLaunch': True, 'unitPassed': '363'}),
                             ('checks', {'packagedIsolatedLaunch': True, 'unitPassed': 0}),
                             ('checks', {'packagedIsolatedLaunch': True, 'unitPassed': 363.0}),
                             ('checks', {'packagedIsolatedLaunch': True, 'unitPassed': True})):
            with self.subTest(field=field):
                original = self.report[field]
                self.report[field] = value
                self.assertNotEqual(self.launch().returncode, 0)
                self.assertFalse(self.trace.exists())
                self.report[field] = original

    def test_refuses_mismatched_candidate_digests_and_directory(self):
        for field, value in (('portableExecutableSha256', '0' * 64), ('appAsarSha256', '0' * 64),
                             ('unpackedDirectory', 'release/candidate-0.1.6-other/win-unpacked')):
            with self.subTest(field=field):
                original = self.report[field]
                self.report[field] = value
                self.assertNotEqual(self.launch().returncode, 0)
                self.assertFalse(self.trace.exists())
                self.report[field] = original
