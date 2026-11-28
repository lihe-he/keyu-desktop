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

function Remove-GeneratedPath {
    param(
        [Parameter(Mandatory = $true)][string]$CandidatePath,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    if (-not (Test-Path -LiteralPath $CandidatePath)) {
        return
    }
    $resolved = Resolve-FullPath $CandidatePath
    Assert-WithinProject $resolved $ProjectRoot
    Assert-NoReparsePoint $resolved
    if ($PSCmdlet.ShouldProcess($resolved, "删除可重建产物")) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
        Write-Output "已删除：$resolved"
    }
}

$projectRoot = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath '..')
$generatedDirectories = @(".test-data", "out", "test-results", "playwright-report")
foreach ($directoryName in $generatedDirectories) {
    Remove-GeneratedPath (Join-Path -Path $projectRoot -ChildPath $directoryName) $projectRoot
}

$releaseRoot = Join-Path -Path $projectRoot -ChildPath 'release'
if (Test-Path -LiteralPath $releaseRoot) {
    $keepRoot = $null
    if ($KeepCandidate) {
        if ([System.IO.Path]::IsPathRooted($KeepCandidate)) {
            throw '保留候选必须使用相对于项目根目录的路径。'
        }
        $keepRoot = Resolve-FullPath (Join-Path -Path $projectRoot -ChildPath $KeepCandidate)
        Assert-WithinProject $keepRoot $projectRoot
        $releasePrefix = (Resolve-FullPath $releaseRoot).TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
        if (-not $keepRoot.StartsWith($releasePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "保留候选必须位于项目 release 目录内。"
        }
        if (-not (Test-Path -LiteralPath $keepRoot -PathType Container)) {
            throw "保留候选目录不存在：$keepRoot"
        }
        Assert-NoReparsePoint $keepRoot
    }

    Assert-NoReparsePoint $releaseRoot
    foreach ($entry in @(Get-ChildItem -LiteralPath $releaseRoot -Force)) {
        $entryPath = Resolve-FullPath $entry.FullName
        if ($keepRoot -and ($entryPath -eq $keepRoot -or $keepRoot.StartsWith($entryPath.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase))) {
            Write-Output "保留：$entryPath"
            continue
        }
        Remove-GeneratedPath $entryPath $projectRoot
    }

    if (-not (Get-ChildItem -LiteralPath $releaseRoot -Force -ErrorAction SilentlyContinue)) {
        Remove-GeneratedPath $releaseRoot $projectRoot
    }
}
