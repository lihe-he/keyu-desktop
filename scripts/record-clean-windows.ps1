[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Fresh', 'Upgrade')]
    [string]$Scenario,

    [Parameter(Mandatory = $true)]
    [ValidateSet('Baseline', 'Installed', 'Reinstalled', 'LegacyInstalled', 'Upgraded', 'Uninstalled')]
    [string]$Stage,

    [Parameter(Mandatory = $true)]
    [string]$ProfileId,

    [string]$InstallDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-Field($Object, [string]$Name) {
    if ($null -eq $Object) { return '' }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property -or $null -eq $property.Value) { return '' }
    return [string]$property.Value
}

function Get-HashIfFile([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}

function Get-LocalTag([string]$Value) {
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        return ([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value)))).Replace('-', '').ToLowerInvariant().Substring(0, 16)
    } finally { $hasher.Dispose() }
}

function Get-SafeVersion($Value) {
    if ([string]$Value -cmatch '\A\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\z') { return [string]$Value }
    if ([string]$Value -cmatch '\A(\d+\.\d+\.\d+)\.0\z') { return $Matches[1] }
}

if (-not [Environment]::Is64BitProcess) { throw 'Use the 64-bit Windows PowerShell on the test machine.' }
if ($ProfileId -cnotmatch '\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z') {
    throw 'Use the lowercase UUID v4 passed to --campus-verification-profile.'
}
$recordStages = if ($Scenario -eq 'Fresh') { @('Baseline', 'Installed', 'Reinstalled', 'Uninstalled') } else { @('Baseline', 'LegacyInstalled', 'Upgraded', 'Uninstalled') }
$recordStageIndex = [Array]::IndexOf($recordStages, ($recordStages | Where-Object { $_ -eq $Stage }))
if ($recordStageIndex -lt 0) { throw 'This stage does not belong to the selected scenario.' }
$Stage = $recordStages[$recordStageIndex]
$Scenario = if ($Scenario -eq 'Fresh') { 'Fresh' } else { 'Upgrade' }
if (-not $InstallDirectory) {
    $recordTargetName = if ($Scenario -eq 'Fresh') { 'Installed' } else { 'UpgradeInstalled' }
    $InstallDirectory = Join-Path -Path "$env:SystemDrive\KeyuAcceptance" -ChildPath $recordTargetName
}
if ($InstallDirectory -notmatch '\A[A-Za-z]:[\\/]') { throw 'Use an absolute install directory on the test machine.' }
$recordInstall = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd([char[]]'\/')
if ($recordInstall.Length -le 2) { throw 'Use a dedicated directory below the drive root.' }
$recordExe = Join-Path $recordInstall 'CampusCourseDesktop.exe'

$recordCandidate = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'candidate-evidence.json') | ConvertFrom-Json
$recordVersion = Get-SafeVersion $recordCandidate.version
$recordOldVersion = Get-SafeVersion $recordCandidate.legacyVersion
if ($recordCandidate.schemaVersion -ne 1 -or -not $recordVersion -or -not $recordOldVersion -or $recordVersion -eq $recordOldVersion -or
    $recordCandidate.installerSha256 -cnotmatch '\A[0-9a-f]{64}\z' -or $recordCandidate.appAsarSha256 -cnotmatch '\A[0-9a-f]{64}\z' -or
    $recordCandidate.legacyInstallerSha256 -cnotmatch '\A[0-9a-f]{64}\z') {
    throw 'The candidate evidence manifest is invalid. Use a complete acceptance kit.'
}
$recordInstallerHash = Get-HashIfFile (Join-Path $PSScriptRoot "CampusCourseDesktop-Setup-$recordVersion-x64.exe")
$recordLegacyHash = if ($Scenario -eq 'Upgrade') { Get-HashIfFile (Join-Path $PSScriptRoot "CampusCourseDesktop-Setup-$recordOldVersion-x64.exe") }

$recordOs = Get-CimInstance -ClassName Win32_OperatingSystem -Property Version, BuildNumber, ProductType
$recordBuild = [int]$recordOs.BuildNumber
$recordArch = @(Get-CimInstance -ClassName Win32_Processor -Property Architecture | ForEach-Object { [int]$_.Architecture } | Sort-Object -Unique)
$recordFamily = if ($recordOs.ProductType -ne 1 -or $recordOs.Version -notmatch '\A10\.0\.' -or $recordBuild -lt 10240) { 'unsupported' } elseif ($recordBuild -lt 22000) { 'Windows 10' } else { 'Windows 11' }
$recordX64 = $recordArch.Count -eq 1 -and $recordArch[0] -eq 9

$recordTag = Get-LocalTag $ProfileId
$recordTargetTag = Get-LocalTag "$ProfileId|$($recordInstall.ToUpperInvariant())"
$recordDir = Join-Path $PSScriptRoot 'evidence'
if (Test-Path -LiteralPath $recordDir) {
    $recordDirItem = Get-Item -LiteralPath $recordDir -Force
    if (-not $recordDirItem.PSIsContainer -or ($recordDirItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'The evidence directory is not an ordinary local folder.' }
}
$recordPrefix = "$Scenario-$recordTag"
if ($recordStageIndex -gt 0) {
    $recordPriorStage = $recordStages[$recordStageIndex - 1]
    $recordPriorFile = Join-Path $recordDir "$recordPrefix-$recordPriorStage.json"
    if (-not (Test-Path -LiteralPath $recordPriorFile -PathType Leaf)) { throw "Record $recordPriorStage from the same test machine and profile first." }
    $recordPrior = Get-Content -Raw -Encoding UTF8 -LiteralPath $recordPriorFile | ConvertFrom-Json
    if ($recordPrior.schemaVersion -ne 1 -or $recordPrior.stage -cne $recordPriorStage -or $recordPrior.scenario -cne $Scenario -or
        $recordPrior.profileTag -cne $recordTag -or $recordPrior.installDirectoryTag -cne $recordTargetTag -or
        $recordPrior.os.family -cne $recordFamily -or $recordPrior.os.build -ne $recordBuild -or
        $recordPrior.os.x64 -ne $recordX64 -or $recordPrior.candidate.installerSha256 -cne $recordCandidate.installerSha256 -or
        $recordPrior.candidate.appAsarSha256 -cne $recordCandidate.appAsarSha256 -or
        $recordPrior.candidate.legacyInstallerSha256 -cne $recordCandidate.legacyInstallerSha256) {
        throw 'The preceding record belongs to a different candidate, system, or install directory.'
    }
}

$recordRegistryReadable = $true
$recordRegistry = @()
foreach ($recordScope in @('HKCU', 'HKLM', 'HKLM32')) {
    $recordRegRoot = switch ($recordScope) {
        'HKCU' { 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' }
        'HKLM' { 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall' }
        'HKLM32' { 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' }
    }
    try {
        if (Test-Path -LiteralPath $recordRegRoot) {
            foreach ($recordRegItem in Get-ChildItem -LiteralPath $recordRegRoot) {
                $recordValues = Get-ItemProperty -LiteralPath $recordRegItem.PSPath
                if ($null -ne $recordValues) { $recordRegistry += [pscustomobject]@{ Scope = $recordScope; Values = $recordValues } }
            }
        }
    } catch { $recordRegistryReadable = $false }
}
# The default electron-builder NSIS GUID is derived from cn.campuscourse.desktop.
$recordAppGuid = 'c9d13051-5fde-5871-8a03-044946d2ac40'
$recordAppName = -join @([char]0x7f51, [char]0x8bfe, [char]0x52a9, [char]0x624b)
$recordRegistrations = @($recordRegistry | Where-Object {
    ([string](Get-Field $_.Values 'PSChildName')).Trim([char[]]'{}') -eq $recordAppGuid -or
    [string](Get-Field $_.Values 'DisplayName') -match "\A($recordAppName|CampusCourseDesktop|Keyu Desktop)(\s|\z)"
} | ForEach-Object {
    $location = ([string](Get-Field $_.Values 'InstallLocation')).Trim().Trim('"').TrimEnd([char[]]'\/')
    $icon = (([string](Get-Field $_.Values 'DisplayIcon')) -replace ',\s*-?\d+\s*\z', '').Trim().Trim('"')
    [ordered]@{ scope = $_.Scope; version = (Get-SafeVersion (Get-Field $_.Values 'DisplayVersion')); targetMatches = ($location -eq $recordInstall -or $icon -eq $recordExe) }
})

$recordToolCommands = @('node','pnpm','npm','java','javac','sqlite3','psql','mysql','sqlcmd','mongod','git','msbuild','devenv')
$recordTools = @($recordToolCommands | Where-Object { Get-Command -Name $_ -CommandType Application -ErrorAction SilentlyContinue })
$recordToolPackages = [ordered]@{
    node = '\A(Node\.js|NVM for Windows)(\s|\z)'
    java = '\A(Java|OpenJDK|Eclipse Temurin|Amazon Corretto|Microsoft Build of OpenJDK)(\s|\z)'
    database = '\A((Microsoft )?SQL Server \d{4}( \(64-bit\))?|PostgreSQL \d+(\.\d+)*|MariaDB \d+(\.\d+)*|MySQL Server \d+(\.\d+)*|MongoDB( Server)? \d+(\.\d+)*|SQLite \d+(\.\d+)*)(\s|\z)'
    ide = '\A(Microsoft Visual Studio (Community|Professional|Enterprise|Build Tools)|Microsoft Visual Studio Code|Visual Studio (Community|Professional|Enterprise|Build Tools)|JetBrains)(\s|\z)'
}
$recordNames = @($recordRegistry | ForEach-Object { Get-Field $_.Values 'DisplayName' })
$recordInstalledTools = @($recordToolPackages.Keys | Where-Object { $recordNames -match $recordToolPackages[$_] })

$recordRunning = @(Get-Process -Name 'CampusCourseDesktop' -ErrorAction SilentlyContinue).Count
$recordExeExists = Test-Path -LiteralPath $recordExe -PathType Leaf
$recordFileVersion = if ($recordExeExists) { Get-SafeVersion (Get-Item -LiteralPath $recordExe).VersionInfo.FileVersion }
$recordAppHash = Get-HashIfFile (Join-Path $recordInstall 'resources\app.asar')
$recordProfileRoot = Join-Path ([IO.Path]::GetTempPath()) "CampusCourseDesktop-verification\$ProfileId"
$recordDb = Join-Path $recordProfileRoot 'campus.sqlite3'
$recordDatabaseExists = Test-Path -LiteralPath $recordDb -PathType Leaf
$recordExpectedVersion = if ($Stage -eq 'LegacyInstalled') { $recordOldVersion } else { $recordVersion }
$recordMismatches = @(
    if (-not $recordX64 -or $recordFamily -eq 'unsupported') { 'requires-windows-10-or-11-x64' }
    if ($recordCandidate.installerSha256 -cne $recordInstallerHash) { 'candidate-installer-missing-or-mismatched' }
    if ($Scenario -eq 'Upgrade' -and $recordCandidate.legacyInstallerSha256 -cne $recordLegacyHash) { 'published-legacy-installer-missing-or-mismatched' }
    if (-not $recordRegistryReadable) { 'uninstall-registry-not-fully-readable' }
    if ($recordRunning) { 'campus-course-desktop-still-running' }
    if ($recordTools.Count -or $recordInstalledTools.Count) { 'development-tools-detected' }
    if ($Stage -eq 'Baseline' -or $Stage -eq 'Uninstalled') {
        if ($recordRegistrations.Count) { 'registered-installation-present' }
        if ($recordExeExists -or $recordAppHash) { 'installed-files-present' }
    } else {
        if (-not $recordExeExists -or $recordFileVersion -cne $recordExpectedVersion) { 'installed-executable-missing-or-wrong-version' }
        if ($recordRegistrations.Count -ne 1 -or $recordRegistrations[0].scope -ne 'HKCU' -or $recordRegistrations[0].version -cne $recordExpectedVersion -or -not $recordRegistrations[0].targetMatches) { 'current-user-registration-missing-or-mismatched' }
        if ($Stage -ne 'LegacyInstalled' -and $recordCandidate.appAsarSha256 -cne $recordAppHash) { 'installed-app-asar-missing-or-mismatched' }
    }
    if ($Stage -eq 'Baseline') {
        if (Test-Path -LiteralPath $recordInstall) { 'install-directory-already-exists' }
        if (Test-Path -LiteralPath $recordProfileRoot) { 'verification-profile-directory-already-exists' }
    } elseif (-not $recordDatabaseExists) { 'verification-database-missing' }
)

$record = [ordered]@{
    kind = 'clean-windows-machine-observations'; schemaVersion = 1; capturedAt = [DateTime]::UtcNow.ToString('o'); scenario = $Scenario; stage = $Stage
    profileTag = $recordTag; installDirectoryTag = $recordTargetTag
    os = [ordered]@{ family = $recordFamily; build = $recordBuild; x64 = $recordX64; nativeArchitectureCodes = $recordArch }
    candidate = $recordCandidate | Select-Object version, installerSha256, appAsarSha256, legacyVersion, legacyInstallerSha256
    observations = [ordered]@{
        candidateInstallerMatches = ($recordCandidate.installerSha256 -ceq $recordInstallerHash)
        legacyInstallerMatches = $(if ($Scenario -eq 'Upgrade') { $recordCandidate.legacyInstallerSha256 -ceq $recordLegacyHash })
        registryReadable = $recordRegistryReadable; registrations = $recordRegistrations; runningAppProcesses = $recordRunning
        executableExists = $recordExeExists; executableVersion = $recordFileVersion; installedAppAsarSha256 = $recordAppHash
        isolatedDatabaseExists = $recordDatabaseExists; developerCommands = $recordTools; installedToolCategories = $recordInstalledTools
    }
    machineMismatches = $recordMismatches; humanChecklistRequired = $true
}

if (-not (Test-Path -LiteralPath $recordDir)) { $null = New-Item -Path $recordDir -ItemType Directory }
$recordFile = Join-Path $recordDir "$recordPrefix-$Stage.json"
$recordStream = [IO.File]::Open($recordFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $recordBytes = [Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 8) + "`n")
    $recordStream.Write($recordBytes, 0, $recordBytes.Length)
} finally { $recordStream.Dispose() }
Write-Output "Saved evidence/$recordPrefix-$Stage.json"
if ($recordMismatches.Count) { Write-Output ('Machine mismatches: ' + ($recordMismatches -join ', ')) }
else { Write-Output 'No machine mismatch found. Complete the human checklist for this stage.' }
