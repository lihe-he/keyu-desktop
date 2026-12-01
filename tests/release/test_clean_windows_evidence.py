"""Exercise the guest evidence recorder without installing or running any fixture bytes."""
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
import uuid


PROJECT = pathlib.Path(__file__).parents[2]
POWERSHELL = shutil.which('powershell.exe')
VERSION = '0.1.6'
INSTALLER = f'CampusCourseDesktop-Setup-{VERSION}-x64.exe'
LEGACY = 'CampusCourseDesktop-Setup-0.1.4-x64.exe'
CURRENT_BYTES = b'candidate-installer-fixture'
LEGACY_BYTES = b'legacy-installer-fixture'
ASAR_BYTES = b'expected-installed-asar-fixture'


def digest(value):
    return hashlib.sha256(value).hexdigest()


def windows_powershell_env(**extra):
    # PowerShell 7's process environment can otherwise leak incompatible module paths to 5.1.
    return {**{name: value for name, value in os.environ.items() if name.casefold() != 'psmodulepath'}, **extra}


HARNESS = r'''
$ErrorActionPreference = 'Stop'
$m = Get-Content -Raw -LiteralPath $env:KEYU_EVIDENCE_FIXTURE | ConvertFrom-Json
# Shadow only native observations. Files, hashes, paths and receipt history are real.
function Get-CimInstance {
    param($ClassName,$Property)
    if ($ClassName -eq 'Win32_OperatingSystem') { return $m.os }
    if ($ClassName -eq 'Win32_Processor') { return [pscustomobject]@{ Architecture = $m.arch } }
    throw 'Unexpected CIM query'
}
function Get-ChildItem {
    param($LiteralPath)
    if ($LiteralPath.StartsWith('HKCU:')) {
        [pscustomobject]@{ PSPath = 'EmptyUninstallKey' }
        if ($m.registered) { [pscustomobject]@{ PSPath = 'SyntheticInstall' } }
    }
}
function Test-Path {
    [CmdletBinding()]
    param($LiteralPath,$PathType)
    if ($LiteralPath -match '\AHK(?:CU|LM):\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\?\z') { return $true }
    if ($null -eq $PathType) { return Microsoft.PowerShell.Management\Test-Path -LiteralPath $LiteralPath }
    return Microsoft.PowerShell.Management\Test-Path -LiteralPath $LiteralPath -PathType $PathType
}
function Get-ItemProperty {
    param($LiteralPath)
    if ($LiteralPath -eq 'EmptyUninstallKey') { return }
    if ($LiteralPath -ne 'SyntheticInstall') { throw 'Unexpected registry read' }
    return [pscustomobject]@{
        PSChildName = 'c9d13051-5fde-5871-8a03-044946d2ac40'; DisplayVersion = $m.version;
        DisplayIcon = ('"' + $m.registrationExe + '",0')
    }
}
function Get-Command {
    [CmdletBinding()]
    param($Name,$CommandType)
    if ($Name -eq $m.tool) { return [pscustomobject]@{ Name = $Name } }
}
function Get-Process {
    [CmdletBinding()]
    param($Name)
    if ($m.running) { return [pscustomobject]@{ Name = $Name } }
}
function Get-Item {
    [CmdletBinding()]
    param($LiteralPath,[switch]$Force)
    if ($LiteralPath -eq $m.installedExe) { return [pscustomobject]@{ VersionInfo = [pscustomobject]@{ FileVersion = $m.version } } }
    Microsoft.PowerShell.Management\Get-Item -LiteralPath $LiteralPath -Force:$Force
}
& $m.recorder -Scenario $m.scenario -Stage $m.stage -ProfileId $m.profile -InstallDirectory $m.installDir
'''


@unittest.skipUnless(os.name == 'nt' and POWERSHELL, 'Windows PowerShell is required')
class CleanWindowsEvidence(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='keyu-evidence-fixture-')
        self.root = pathlib.Path(self.temporary.name).resolve()
        self.kit = self.root / 'materials'
        self.kit.mkdir()
        self.install = self.root / 'private-install-path'
        self.profile = str(uuid.uuid4())
        self.db = self.root / 'CampusCourseDesktop-verification' / self.profile / 'campus.sqlite3'
        self.manifest = {'schemaVersion': 1, 'version': VERSION, 'installerSha256': digest(CURRENT_BYTES),
                         'appAsarSha256': digest(ASAR_BYTES), 'legacyVersion': '0.1.4',
                         'legacyInstallerSha256': digest(LEGACY_BYTES)}
        (self.kit / 'candidate-evidence.json').write_text(json.dumps(self.manifest), encoding='ascii')
        (self.kit / INSTALLER).write_bytes(CURRENT_BYTES)
        self.recorder = self.kit / 'record-clean-windows.ps1'
        shutil.copyfile(PROJECT / 'scripts/record-clean-windows.ps1', self.recorder)
        self.harness = self.root / 'harness.ps1'
        self.harness.write_text(HARNESS, encoding='ascii')
        self.input = self.root / 'fixture-input.json'

    def tearDown(self):
        assert self.root.parent == pathlib.Path(tempfile.gettempdir()).resolve()
        self.temporary.cleanup()

    def run_recorder(self, stage, scenario='Fresh', expect_ok=True, **patch):
        installed_exe = str(self.install / 'CampusCourseDesktop.exe')
        request = dict(stage=stage, scenario=scenario, profile=self.profile, recorder=str(self.recorder),
                       installDir=str(self.install), installedExe=installed_exe, registrationExe=installed_exe,
                       os=dict(Version='10.0.22631', BuildNumber='22631', ProductType=1),
                       arch=9, running=False, registered=False, tool='', version=VERSION)
        request.update(patch)
        self.input.write_text(json.dumps(request), encoding='ascii')
        env = windows_powershell_env(KEYU_EVIDENCE_FIXTURE=str(self.input), TEMP=str(self.root), TMP=str(self.root))
        run = subprocess.run([POWERSHELL, '-NoProfile', '-NonInteractive', '-File', str(self.harness)],
                             env=env, capture_output=True, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
        if not expect_ok:
            self.assertNotEqual(run.returncode, 0, run.stdout)
            return run.stderr.decode(errors='replace')
        self.assertEqual(run.returncode, 0, run.stderr.decode(errors='replace'))
        path, = (self.kit / 'evidence').glob(f'{scenario}-*-{stage}.json')
        text = path.read_text(encoding='utf-8')
        self.assertNotIn(self.profile, text)
        self.assertNotIn('private-install-path', text)
        record = json.loads(text)
        self.assertTrue(record['humanChecklistRequired'])
        self.assertNotIn('passed', record)
        return record

    def install_fixture(self, asar=ASAR_BYTES):
        (self.install / 'resources').mkdir(parents=True)
        (self.install / 'CampusCourseDesktop.exe').write_bytes(b'fake-exe')
        (self.install / 'resources/app.asar').write_bytes(asar)
        self.db.parent.mkdir(parents=True)
        self.db.write_bytes(b'opaque-db-fixture')

    def uninstall_fixture(self):
        (self.install / 'CampusCourseDesktop.exe').unlink()
        (self.install / 'resources/app.asar').unlink()

    def test_fresh_receipts_keep_machine_checks_and_manual_checks_separate(self):
        base = self.run_recorder('Baseline')
        self.assertEqual(base['os']['family'], 'Windows 11')
        self.assertEqual(base['machineMismatches'], [])
        self.install_fixture()
        for stage in ('Installed', 'Reinstalled'):
            receipt = self.run_recorder(stage, registered=True)
            self.assertEqual(receipt['machineMismatches'], [])
            self.assertEqual(receipt['profileTag'], base['profileTag'])
            self.assertEqual(receipt['observations']['installedAppAsarSha256'], self.manifest['appAsarSha256'])
        self.uninstall_fixture()
        self.assertEqual(self.run_recorder('Uninstalled')['machineMismatches'], [])
        self.assertEqual(self.db.read_bytes(), b'opaque-db-fixture')

    def test_same_version_wrong_installed_asar_and_wrong_registration_path_are_visible(self):
        self.run_recorder('Baseline')
        self.install_fixture(asar=b'another-0.1.6-build')
        receipt = self.run_recorder('Installed', registered=True, registrationExe=str(self.root / 'old/CampusCourseDesktop.exe'))
        self.assertEqual(set(receipt['machineMismatches']), {
            'current-user-registration-missing-or-mismatched', 'installed-app-asar-missing-or-mismatched'})

    def test_preflight_flags_wrong_architecture_existing_registration_tools_and_modified_installer(self):
        (self.kit / INSTALLER).write_bytes(b'wrong-same-name-installer')
        receipt = self.run_recorder('Baseline', arch=12, registered=True, running=True, tool='node')
        self.assertFalse(receipt['os']['x64'])
        self.assertEqual(receipt['observations']['developerCommands'], ['node'])
        self.assertEqual(set(receipt['machineMismatches']), {
            'requires-windows-10-or-11-x64', 'candidate-installer-missing-or-mismatched',
            'campus-course-desktop-still-running', 'development-tools-detected', 'registered-installation-present'})

    def test_windows_server_cannot_fill_the_workstation_gate(self):
        receipt = self.run_recorder('Baseline', os=dict(Version='10.0.26100', BuildNumber='26100', ProductType=3))
        self.assertEqual(receipt['os']['family'], 'unsupported')
        self.assertIn('requires-windows-10-or-11-x64', receipt['machineMismatches'])

    def test_upgrade_records_windows_10_and_published_start_separately(self):
        (self.kit / LEGACY).write_bytes(LEGACY_BYTES)
        win10 = dict(Version='10.0.19045', BuildNumber='19045', ProductType=1)
        baseline = self.run_recorder('Baseline', scenario='Upgrade', os=win10)
        self.assertEqual(baseline['os']['family'], 'Windows 10')
        self.assertTrue(baseline['observations']['legacyInstallerMatches'])
        self.install_fixture(asar=b'legacy-app')
        old = self.run_recorder('LegacyInstalled', scenario='Upgrade', registered=True, os=win10, version='0.1.4')
        self.assertEqual(old['machineMismatches'], [])
        (self.install / 'resources/app.asar').write_bytes(ASAR_BYTES)
        self.assertEqual(self.run_recorder('Upgraded', scenario='Upgrade', registered=True, os=win10)['machineMismatches'], [])
        self.uninstall_fixture()
        self.db.unlink()
        receipt = self.run_recorder('Uninstalled', scenario='Upgrade', registered=True, os=win10)
        self.assertEqual(set(receipt['machineMismatches']), {'registered-installation-present', 'verification-database-missing'})

    def test_refuses_missing_prior_stage_wrong_os_or_overwriting_a_receipt(self):
        self.assertIn('Record Baseline', self.run_recorder('Installed', expect_ok=False))
        self.run_recorder('Baseline')
        self.assertIn('different candidate, system, or install directory', self.run_recorder('Installed', expect_ok=False, arch=12))
        path, = (self.kit / 'evidence').glob('Fresh-*-Baseline.json')
        previous = path.read_bytes()
        self.run_recorder('Baseline', expect_ok=False)
        self.assertEqual(path.read_bytes(), previous)

    def test_kit_checks_the_manifest_against_both_candidate_artifacts(self):
        scripts = self.root / 'scripts'
        scripts.mkdir()
        docs = self.root / 'docs'
        docs.mkdir()
        (docs / '干净Windows验收.md').write_text('guide', encoding='ascii')
        self.recorder.replace(scripts / self.recorder.name)
        prepare = scripts / 'prepare-acceptance-kit.ps1'
        shutil.copyfile(PROJECT / 'scripts/prepare-acceptance-kit.ps1', prepare)
        (self.root / 'package.json').write_text(json.dumps({'version': VERSION}), encoding='ascii')
        build = self.root / 'release/candidate-test'
        asar = build / 'win-unpacked/resources/app.asar'
        asar.parent.mkdir(parents=True)
        source = build / INSTALLER
        source.write_bytes(CURRENT_BYTES)
        proof = self.root / 'integrity.json'
        proof.write_text(json.dumps({'passed': True, 'version': VERSION,
                                     'installerPath': source.relative_to(self.root).as_posix(),
                                     'unpackedDirectory': 'release/candidate-test/win-unpacked',
                                     'installerSha256': digest(CURRENT_BYTES), 'asarSha256': digest(ASAR_BYTES)}), encoding='ascii')
        result = self.root / 'release/offline-test-kit'
        args = [POWERSHELL, '-NoProfile', '-NonInteractive', '-File', str(prepare),
                '-InstallerPath', str(source), '-OutputDirectory', str(result), '-IntegrityReportPath', str(proof)]
        asar.write_bytes(b'other-candidate')
        rejected = subprocess.run(args, env=windows_powershell_env(), capture_output=True, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
        self.assertNotEqual(rejected.returncode, 0)
        self.assertFalse(result.exists())
        asar.write_bytes(ASAR_BYTES)
        accepted = subprocess.run(args, env=windows_powershell_env(), capture_output=True, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
        self.assertEqual(accepted.returncode, 0, accepted.stderr.decode(errors='replace'))
        self.assertEqual((result / INSTALLER).read_bytes(), CURRENT_BYTES)
        self.assertEqual((result / self.recorder.name).read_bytes(), (scripts / self.recorder.name).read_bytes())
        self.assertEqual(json.loads((result / 'candidate-evidence.json').read_text(encoding='ascii'))['appAsarSha256'], digest(ASAR_BYTES))
