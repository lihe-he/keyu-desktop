"""Sandboxed regression tests for generated-file cleanup on Windows."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


PROJECT_ROOT = Path(__file__).parents[2]
CLEANUP_SCRIPT = PROJECT_ROOT / 'scripts' / 'cleanup-generated.ps1'
POWERSHELL = shutil.which('pwsh') or shutil.which('powershell')


@unittest.skipUnless(os.name == 'nt' and POWERSHELL, 'requires Windows PowerShell')
class CleanupGenerated(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name) / 'sandbox-project'
        self.root.mkdir()
        scripts = self.root / 'scripts'
        scripts.mkdir()
        self.script = scripts / 'cleanup-generated.ps1'
        shutil.copyfile(CLEANUP_SCRIPT, self.script)
        self.create_fixture()

    def tearDown(self):
        self.temporary.cleanup()

    def create_fixture(self):
        for name in ('.test-data', 'out', 'test-results', 'playwright-report'):
            directory = self.root / name
            directory.mkdir()
            (directory / 'fixture.txt').write_text(name, encoding='utf-8')

        release = self.root / 'release'
        (release / 'candidate-keep' / 'nested').mkdir(parents=True)
        (release / 'candidate-discard').mkdir()
        (release / 'candidate-keep' / 'nested' / 'fixture.txt').write_text('keep', encoding='utf-8')
        (release / 'candidate-discard' / 'fixture.txt').write_text('discard', encoding='utf-8')
        for name, filename in (('src', 'sentinel.ts'), ('.git', 'sentinel'), ('node_modules', 'sentinel')):
            directory = self.root / name
            directory.mkdir()
            (directory / filename).write_text(name, encoding='utf-8')
        (self.root / 'reports').mkdir()
        self.report_path = self.root / 'reports/manual-acceptance-candidate.json'
        self.report_path.write_text(json.dumps({
            'candidateKind': 'development-candidate', 'candidate': 'candidate-discard',
            'sourceCommit': 'a' * 40, 'unpackedDirectory': 'release/candidate-discard/win-unpacked',
            'portableExecutableSha256': 'a' * 64, 'appAsarSha256': 'b' * 64,
            'checks': {
                'unitPassed': 412, 'build': 'passed', 'desktopPassed': 'passed',
                'releaseScriptOfflinePassed': '63 passed', 'packagedIsolatedLaunch': True,
                'publicUnauthenticatedEntries': ['chaoxing', 'icourse', 'zhihuishu'],
            },
        }), encoding='utf-8')

    def run_cleanup(self, *arguments, input_text=None):
        noninteractive = '-Confirm' not in arguments
        return subprocess.run(
            [POWERSHELL, '-NoLogo', '-NoProfile', *(('-NonInteractive',) if noninteractive else ()),
             '-ExecutionPolicy', 'Bypass', '-File', str(self.script), *arguments],
            capture_output=True,
            encoding='utf-8',
            errors='replace',
            timeout=30,
            check=False,
            input=input_text,
        )

    def create_junction(self, junction, target):
        quote = lambda value: "'" + str(value).replace("'", "''") + "'"
        return subprocess.run(
            [POWERSHELL, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
             f"New-Item -ItemType Junction -Path {quote(junction)} -Target {quote(target)} | Out-Null"],
            capture_output=True,
            encoding='utf-8',
            errors='replace',
            timeout=30,
            check=False,
        )

    def test_whatif_preserves_generated_paths_and_kept_candidate(self):
        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep', '-WhatIf')

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for name in ('.test-data', 'out', 'test-results', 'playwright-report', 'release/candidate-discard'):
            self.assertTrue((self.root / name).exists(), name)
        self.assertTrue((self.root / 'release/candidate-keep/nested/fixture.txt').is_file())
        self.assertTrue((self.root / 'src/sentinel.ts').is_file())
        self.assertTrue((self.root / '.git/sentinel').is_file())
        self.assertTrue((self.root / 'node_modules/sentinel').is_file())
        self.assertEqual(json.loads(self.report_path.read_text(encoding='utf-8'))['candidateKind'], 'development-candidate')
        self.assertEqual(list(self.report_path.parent.glob('.manual-acceptance-candidate.*.tmp')), [])

    def test_whatif_with_only_kept_candidate_is_noop(self):
        for name in ('.test-data', 'out', 'test-results', 'playwright-report'):
            shutil.rmtree(self.root / name)
        shutil.rmtree(self.root / 'release/candidate-discard')

        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep', '-WhatIf')

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.root / 'release/candidate-keep/nested/fixture.txt').is_file())
        self.assertEqual(json.loads(self.report_path.read_text(encoding='utf-8'))['candidateKind'], 'development-candidate')
        self.assertEqual(list(self.report_path.parent.glob('.manual-acceptance-candidate.*.tmp')), [])

    def test_removes_only_generated_paths_and_preserves_selected_candidate(self):
        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep')

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for name in ('.test-data', 'out', 'test-results', 'playwright-report', 'release/candidate-discard'):
            self.assertFalse((self.root / name).exists(), name)
        self.assertEqual(
            (self.root / 'release/candidate-keep/nested/fixture.txt').read_text(encoding='utf-8'),
            'keep',
        )
        self.assertEqual((self.root / 'src/sentinel.ts').read_text(encoding='utf-8'), 'src')
        self.assertEqual((self.root / '.git/sentinel').read_text(encoding='utf-8'), '.git')
        self.assertEqual((self.root / 'node_modules/sentinel').read_text(encoding='utf-8'), 'node_modules')
        report = json.loads(self.report_path.read_text(encoding='utf-8-sig'))
        self.assertEqual(report['candidateKind'], 'not-retained')
        self.assertIsNone(report['candidate'])
        self.assertIsNone(report['unpackedDirectory'])
        self.assertFalse(report['retained'])
        self.assertIsNone(report['checks']['unitPassed'])
        self.assertFalse(report['checks']['packagedIsolatedLaunch'])
        self.assertEqual(report['checks']['publicUnauthenticatedEntries'], [])
        self.assertEqual(list(self.report_path.parent.glob('.manual-acceptance-candidate.*.tmp')), [])

    def test_confirm_no_keeps_candidate_and_index_together(self):
        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep', '-Confirm', input_text='N\n')

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.root / 'release/candidate-discard/fixture.txt').is_file())
        self.assertEqual(json.loads(self.report_path.read_text(encoding='utf-8'))['candidateKind'], 'development-candidate')

    def test_confirm_yes_deletes_candidate_and_invalidates_index_together(self):
        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep', '-Confirm', input_text='Y\n')

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse((self.root / 'release/candidate-discard').exists())
        report = json.loads(self.report_path.read_text(encoding='utf-8-sig'))
        self.assertEqual(report['candidateKind'], 'not-retained')
        self.assertIsNone(report['unpackedDirectory'])

    def test_full_cleanup_removes_empty_release_root_only(self):
        result = self.run_cleanup()

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for name in ('.test-data', 'out', 'test-results', 'playwright-report', 'release'):
            self.assertFalse((self.root / name).exists(), name)
        self.assertEqual((self.root / 'src/sentinel.ts').read_text(encoding='utf-8'), 'src')
        self.assertEqual((self.root / '.git/sentinel').read_text(encoding='utf-8'), '.git')
        self.assertEqual((self.root / 'node_modules/sentinel').read_text(encoding='utf-8'), 'node_modules')

    def test_rejects_keep_path_outside_release_without_deleting_data(self):
        result = self.run_cleanup('-KeepCandidate', 'release/../src')

        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((self.root / 'out/fixture.txt').is_file())
        self.assertTrue((self.root / 'release/candidate-discard/fixture.txt').is_file())
        self.assertTrue((self.root / 'src/sentinel.ts').is_file())
        self.assertTrue((self.root / '.git/sentinel').is_file())
        self.assertTrue((self.root / 'node_modules/sentinel').is_file())

    def test_rejects_keep_path_when_release_is_absent_before_deleting_data(self):
        shutil.rmtree(self.root / 'release')

        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep')

        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((self.root / '.test-data/fixture.txt').is_file())
        self.assertTrue((self.root / 'out/fixture.txt').is_file())
        self.assertTrue((self.root / 'src/sentinel.ts').is_file())
        self.assertTrue((self.root / '.git/sentinel').is_file())

    def test_reparse_point_target_is_rejected_without_touching_external_data(self):
        external = Path(self.temporary.name) / 'external-data'
        external.mkdir()
        sentinel = external / 'sentinel.txt'
        sentinel.write_text('outside project', encoding='utf-8')
        junction = self.root / 'release' / 'candidate-discard' / 'outside-junction'
        create = self.create_junction(junction, external)
        if create.returncode != 0:
            self.skipTest('PowerShell could not create a junction in the temporary sandbox')

        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep')

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(sentinel.read_text(encoding='utf-8'), 'outside project')
        self.assertTrue((self.root / '.test-data/fixture.txt').is_file())
        self.assertTrue((self.root / 'out/fixture.txt').is_file())
        self.assertTrue((self.root / 'release/candidate-discard/fixture.txt').is_file())
        self.assertTrue((self.root / 'release/candidate-keep/nested/fixture.txt').is_file())
        self.assertTrue((self.root / 'src/sentinel.ts').is_file())
        self.assertTrue((self.root / '.git/sentinel').is_file())
        self.assertTrue((self.root / 'node_modules/sentinel').is_file())

    def test_reparse_point_generated_root_is_rejected_before_any_deletion(self):
        external = Path(self.temporary.name) / 'external-data'
        external.mkdir()
        sentinel = external / 'sentinel.txt'
        sentinel.write_text('outside project', encoding='utf-8')
        shutil.rmtree(self.root / '.test-data')
        junction = self.root / '.test-data'
        create = self.create_junction(junction, external)
        if create.returncode != 0:
            self.skipTest('PowerShell could not create a junction in the temporary sandbox')

        result = self.run_cleanup('-KeepCandidate', 'release/candidate-keep')

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(sentinel.read_text(encoding='utf-8'), 'outside project')
        self.assertTrue((self.root / 'out/fixture.txt').is_file())
        self.assertTrue((self.root / 'release/candidate-discard/fixture.txt').is_file())
        self.assertTrue((self.root / 'release/candidate-keep/nested/fixture.txt').is_file())
        self.assertTrue((self.root / 'src/sentinel.ts').is_file())


if __name__ == '__main__':
    unittest.main()
