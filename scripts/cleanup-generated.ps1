[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$KeepCandidate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Resolve-FullPath {
    param([Parameter(Mandatory = $true)][string]$CandidatePath)

    return [System.IO.Path]::GetFullPath($CandidatePath)
}

function Assert-WithinProject {
    param(
        [Parameter(Mandatory = $true)][string]$CandidatePath,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $prefix = $ProjectRoot.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
    if (-not $CandidatePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "拒绝清理项目目录外的路径：$CandidatePath"
    }
}

function Assert-NoReparsePoint {
    param([Parameter(Mandatory = $true)][string]$CandidatePath)

    $pathRoot = [System.IO.Path]::GetPathRoot($CandidatePath)
    $cursor = $pathRoot
    $segments = $CandidatePath.Substring($pathRoot.Length).Split([char[]]@([char]92, [char]47), [System.StringSplitOptions]::RemoveEmptyEntries)
    foreach ($segment in $segments) {
        $cursor = Join-Path -Path $cursor -ChildPath $segment
        $entry = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
        if (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "拒绝清理重解析点：$cursor"
        }
    }
}

function Assert-NoReparsePointInTree {
    param([Parameter(Mandatory = $true)][string]$CandidatePath)

    Assert-NoReparsePoint $CandidatePath
    $item = Get-Item -LiteralPath $CandidatePath -Force -ErrorAction Stop
    if (-not $item.PSIsContainer) {
        return
    }

    $pending = [System.Collections.Generic.Stack[string]]::new()
    $pending.Push($CandidatePath)
    while ($pending.Count -gt 0) {
        $directory = $pending.Pop()
        foreach ($childPath in [System.IO.Directory]::EnumerateFileSystemEntries($directory)) {
            $attributes = [System.IO.File]::GetAttributes($childPath)
            if (($attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "拒绝清理重解析点：$childPath"
            }
            if (($attributes -band [System.IO.FileAttributes]::Directory) -ne 0) {
                $pending.Push($childPath)
            }
        }
    }
}

$projectRoot = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath '..')
$releaseRoot = Join-Path -Path $projectRoot -ChildPath 'release'
$releaseExists = Test-Path -LiteralPath $releaseRoot
$resolvedReleaseRoot = $null
$keepRoot = $null

if ($releaseExists) {
    $resolvedReleaseRoot = Resolve-FullPath $releaseRoot
    Assert-WithinProject $resolvedReleaseRoot $projectRoot
    Assert-NoReparsePoint $resolvedReleaseRoot
}

if ($KeepCandidate) {
    if ([System.IO.Path]::IsPathRooted($KeepCandidate)) {
        throw '保留候选必须使用相对于项目根目录的路径。'
    }
    if (-not $releaseExists) {
        throw 'release 目录不存在，无法保留候选。'
    }

    $keepRoot = Resolve-FullPath (Join-Path -Path $projectRoot -ChildPath $KeepCandidate)
    Assert-WithinProject $keepRoot $projectRoot
    $releasePrefix = $resolvedReleaseRoot.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
    if (-not $keepRoot.StartsWith($releasePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "保留候选必须位于项目 release 目录内。"
    }
    if (-not (Test-Path -LiteralPath $keepRoot -PathType Container)) {
        throw "保留候选目录不存在：$keepRoot"
    }
    Assert-NoReparsePoint $keepRoot
}

$deletionPaths = [System.Collections.Generic.List[string]]::new()
$generatedDirectories = @(".test-data", "out", "test-results", "playwright-report")
foreach ($directoryName in $generatedDirectories) {
    $path = Join-Path -Path $projectRoot -ChildPath $directoryName
    if (Test-Path -LiteralPath $path) {
        $resolved = Resolve-FullPath $path
        Assert-WithinProject $resolved $projectRoot
        Assert-NoReparsePointInTree $resolved
        $deletionPaths.Add($resolved)
    }
}

if ($releaseExists) {
    foreach ($entry in @(Get-ChildItem -LiteralPath $resolvedReleaseRoot -Force)) {
        $entryPath = Resolve-FullPath $entry.FullName
        if ($keepRoot -and ($entryPath -eq $keepRoot -or $keepRoot.StartsWith($entryPath.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase))) {
            Write-Output "保留：$entryPath"
            continue
        }
        Assert-WithinProject $entryPath $projectRoot
        Assert-NoReparsePointInTree $entryPath
        $deletionPaths.Add($entryPath)
    }
}

function Get-DeletedCandidateReportUpdate {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][System.Collections.Generic.List[string]]$DeletedPaths,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $reportPath = Join-Path $ProjectRoot 'reports\manual-acceptance-candidate.json'
    if (-not (Test-Path -LiteralPath $reportPath -PathType Leaf)) {
        return
    }
    Assert-NoReparsePoint $reportPath

    $report = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($report.PSObject.Properties.Name -notcontains 'candidateKind' -or
        $report.candidateKind -cne 'development-candidate' -or
        $report.PSObject.Properties.Name -notcontains 'unpackedDirectory' -or
        [string]::IsNullOrWhiteSpace([string]$report.unpackedDirectory)) {
        return
    }

    $candidatePath = Resolve-FullPath (Join-Path $ProjectRoot ([string]$report.unpackedDirectory))
    $releasePrefix = (Resolve-FullPath (Join-Path $ProjectRoot 'release')).TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
    if (-not $candidatePath.StartsWith($releasePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        return
    }
    $candidateDeleted = $false
    foreach ($deletedPath in $DeletedPaths) {
        $deletedPrefix = $deletedPath.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
        if ($candidatePath -eq $deletedPath -or $candidatePath.StartsWith($deletedPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            $candidateDeleted = $true
            break
        }
    }
    if (-not $candidateDeleted) {
        $candidateDeleted = -not (Test-Path -LiteralPath $candidatePath)
    }
    if (-not $candidateDeleted) {
        return
    }

    function Set-ReportProperty {
        param(
            [Parameter(Mandatory = $true)][object]$Target,
            [Parameter(Mandatory = $true)][string]$Name,
            [AllowNull()][object]$Value
        )

        if ($Target.PSObject.Properties.Name -contains $Name) {
            $Target.$Name = $Value
        } else {
            $Target | Add-Member -NotePropertyName $Name -NotePropertyValue $Value
        }
    }
    Set-ReportProperty $report 'candidateKind' 'not-retained'
    foreach ($name in @('candidate', 'sourceCommit', 'unpackedDirectory', 'installerPath', 'portableExecutableSha256', 'appAsarSha256', 'installerSha256')) {
        Set-ReportProperty $report $name $null
    }
    Set-ReportProperty $report 'checkedAt' ([DateTime]::UtcNow.ToString('o'))
    Set-ReportProperty $report 'retained' $false
    if ($report.PSObject.Properties.Name -contains 'checks') {
        Set-ReportProperty $report.checks 'build' 'not run for a replacement candidate'
        Set-ReportProperty $report.checks 'unitPassed' $null
        Set-ReportProperty $report.checks 'desktopPassed' 'not run on a retained candidate'
        Set-ReportProperty $report.checks 'releaseScriptOfflinePassed' 'not run on a retained candidate'
        Set-ReportProperty $report.checks 'packagedIsolatedLaunch' $false
        Set-ReportProperty $report.checks 'publicUnauthenticatedEntries' @()
        Set-ReportProperty $report.checks 'releaseIdentityVerified' 'not applicable: candidate deleted'
        Set-ReportProperty $report.checks 'installerSha256Verified' 'not applicable: candidate deleted'
    }
    $message = 'The portable candidate was deleted by cleanup; build a new candidate deliberately before local acceptance.'
    Set-ReportProperty $report 'note' $message

    return [pscustomobject]@{Path=$reportPath; Report=$report}
}

$reportUpdate = Get-DeletedCandidateReportUpdate -DeletedPaths $deletionPaths -ProjectRoot $projectRoot
if ($deletionPaths.Count -gt 0) {
    foreach ($path in $deletionPaths) {
        Write-Output "计划清理：$path"
    }
    $action = "清理 $($deletionPaths.Count) 个生成目录，并同步失效已删除候选索引"
    if ($PSCmdlet.ShouldProcess($projectRoot, $action)) {
        if ($reportUpdate) {
            $temporaryReport = Join-Path (Split-Path -Parent $reportUpdate.Path) ('.manual-acceptance-candidate.' + [guid]::NewGuid().ToString('N') + '.tmp')
            $backupReport = "$temporaryReport.bak"
            try {
                $json = ConvertTo-Json -InputObject $reportUpdate.Report -Depth 20
                [System.IO.File]::WriteAllText($temporaryReport, $json, [System.Text.UTF8Encoding]::new($false))
                [System.IO.File]::Replace($temporaryReport, $reportUpdate.Path, $backupReport)
                [System.IO.File]::Delete($backupReport)
                Write-Output "已标记候选索引：$($reportUpdate.Path)"
            } finally {
                [System.IO.File]::Delete($temporaryReport)
                [System.IO.File]::Delete($backupReport)
            }
        }
        foreach ($path in $deletionPaths) {
            Remove-Item -LiteralPath $path -Recurse -Force -Confirm:$false
            Write-Output "已删除：$path"
        }
    }
}

if ((Test-Path -LiteralPath $releaseRoot -PathType Container) -and -not (Get-ChildItem -LiteralPath $releaseRoot -Force -ErrorAction SilentlyContinue)) {
    $resolved = Resolve-FullPath $releaseRoot
    Assert-WithinProject $resolved $projectRoot
    Assert-NoReparsePointInTree $resolved
    if ($deletionPaths.Count -gt 0) {
        Remove-Item -LiteralPath $resolved -Force -Confirm:$false
        Write-Output "已删除：$resolved"
    } elseif ($PSCmdlet.ShouldProcess($resolved, "删除空的产物目录")) {
        Remove-Item -LiteralPath $resolved -Force -Confirm:$false
        Write-Output "已删除：$resolved"
    }
}
