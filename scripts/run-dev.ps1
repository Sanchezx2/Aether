param(
    [string]$MusicDir = "",
    [switch]$NoUpdate,
    [switch]$Dev,
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$ExePath = Join-Path $RootDir "build\aether.exe"

if ($Rebuild -or (-not (Test-Path $ExePath))) {
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build.ps1")
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
}

$LaunchArgs = @()
if ($MusicDir) {
    $LaunchArgs += @("--music-dir", $MusicDir)
}
if ($NoUpdate) {
    $LaunchArgs += "--no-update"
}
if ($Dev) {
    $LaunchArgs += "--dev"
}

Write-Host "[Aether] Starting $ExePath $($LaunchArgs -join ' ')"
& $ExePath @LaunchArgs
