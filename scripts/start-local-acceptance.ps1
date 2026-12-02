[CmdletBinding()]
param([string]$ProfileId)

$ErrorActionPreference = 'Stop'

function ConvertTo-PowerShellSingleQuotedLiteral([string]$Value) {
    "'" + $Value.Replace("'", "''") + "'"
}

function Assert-CandidateFile([string]$Path, [string]$ExpectedHash) {
    $file = Get-Item -LiteralPath $Path -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $ExpectedHash -cnotmatch '\A[0-9a-f]{64}\z' -or
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ine $ExpectedHash) {
        throw "Candidate file does not match the verified digest: $Path"
    }
}

$root = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
$report = Get-Content -LiteralPath (Join-Path $root 'reports\manual-acceptance-candidate.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$unitPassed=$report.checks.unitPassed
$unitPassedIsInteger = $unitPassed -is [int] -or $unitPassed -is [long]
if ($report.candidateKind -cne 'development-candidate' -or $report.checks.packagedIsolatedLaunch -ne $true -or
    $report.version -cnotmatch '\A\d+\.\d+\.\d+\z' -or $report.candidate -cnotmatch '\A[a-z0-9][a-z0-9-]*\z' -or
    $report.sourceCommit -cnotmatch '\A[0-9a-f]{40}\z' -or !$unitPassedIsInteger -or $unitPassed -le 0) {
    throw 'No verified portable development candidate was selected.'
}
$relative = 'release/candidate-{0}-{1}/win-unpacked' -f $report.version, $report.candidate
if ($report.unpackedDirectory -cne $relative) { throw 'Unexpected portable candidate directory.' }
$candidateDirectory = Join-Path $root $relative
$executable = Join-Path $candidateDirectory 'CampusCourseDesktop.exe'

$resume = $PSBoundParameters.ContainsKey('ProfileId')
if (!$resume) { $ProfileId = [guid]::NewGuid().ToString() }
if ($ProfileId -cnotmatch '\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z') {
    throw 'Use the lowercase ProfileId printed by the initial launch.'
}
$profiles = Join-Path ([IO.Path]::GetTempPath()) 'CampusCourseDesktop-verification'
$profile = Join-Path $profiles $ProfileId
foreach ($directory in @($profiles, $profile)) {
    if (Test-Path -LiteralPath $directory) {
        $item = Get-Item -LiteralPath $directory -Force
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Expected a regular local verification profile directory.'
        }
    }
}
if ($resume -and !(Test-Path -LiteralPath (Join-Path $profile 'campus.sqlite3') -PathType Leaf)) {
    throw 'Cannot resume: the verification profile database is missing.'
}
if (!$resume -and (Test-Path -LiteralPath $profile)) { throw 'New verification profile already exists.' }

Assert-CandidateFile (Join-Path $candidateDirectory 'resources\app.asar') $report.appAsarSha256
Assert-CandidateFile $executable $report.portableExecutableSha256
Start-Process -FilePath $executable -WorkingDirectory $candidateDirectory -ArgumentList "--campus-verification-profile=$ProfileId"
"Started portable candidate $($report.version) ($($report.candidate))."
"Source commit: $($report.sourceCommit)"
"Unit tests: $unitPassed"
"ProfileId: $ProfileId"
$scriptPath = (Get-Item -LiteralPath $PSCommandPath -Force).FullName
$scriptLiteral = ConvertTo-PowerShellSingleQuotedLiteral $scriptPath
$profileLiteral = ConvertTo-PowerShellSingleQuotedLiteral $ProfileId
"Resume: & $scriptLiteral -ProfileId $profileLiteral"
