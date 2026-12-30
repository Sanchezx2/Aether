param(
    [string]$Version = "",
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $RootDir "build"
$ExeSrc = Join-Path $BuildDir "aether.exe"
$LoaderSrc = Join-Path $BuildDir "WebView2Loader.dll"
$IconSrc = Join-Path $RootDir "core-cpp\resources\aether.ico"

# Synchronize brand/version metadata from app-metadata.json
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "sync-metadata.ps1")
if ($LASTEXITCODE -ne 0) {
    throw "sync-metadata.ps1 failed with exit code $LASTEXITCODE"
}

$Meta = Get-Content -Path (Join-Path $RootDir "app-metadata.json") -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $Version) {
    $Version = [string]$Meta.version
}
$AppName = [string]$Meta.name

if ($Rebuild -or (-not (Test-Path $ExeSrc)) -or (-not (Test-Path $LoaderSrc))) {
    Write-Host "[$AppName] Building release binaries..."
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "Build failed with exit code $LASTEXITCODE"
    }
}

$DistRoot = Join-Path $RootDir "dist"
$PackageName = "$AppName-v$Version-win-x64"
$AppUpdateName = "$AppName-app-update-v$Version-win-x64"
$StageDir = Join-Path $DistRoot $PackageName
$AppUpdateStageDir = Join-Path $DistRoot $AppUpdateName
$ZipPath = Join-Path $DistRoot "$PackageName.zip"
$AppUpdateZipPath = Join-Path $DistRoot "$AppUpdateName.zip"

foreach ($p in @($StageDir, $AppUpdateStageDir, $ZipPath, $AppUpdateZipPath)) {
    if (Test-Path $p) {
        Remove-Item $p -Recurse -Force
    }
}

function Copy-AppCoreFiles {
    param([string]$TargetDir)
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

    Copy-Item -Path $ExeSrc -Destination (Join-Path $TargetDir "aether.exe") -Force
    Copy-Item -Path $LoaderSrc -Destination (Join-Path $TargetDir "WebView2Loader.dll") -Force
    if (Test-Path $IconSrc) {
        Copy-Item -Path $IconSrc -Destination (Join-Path $TargetDir "aether.ico") -Force
    }
    Copy-Item -Path (Join-Path $RootDir "ui") -Destination (Join-Path $TargetDir "ui") -Recurse -Force
    $IncludeUmbraAssets = $true
    if (-not $IncludeUmbraAssets) {
        Get-ChildItem -Path (Join-Path $TargetDir "ui\assets") -Filter "umbreon-splash*" -ErrorAction SilentlyContinue | Remove-Item -Force
    }

    $EngineSrc = Join-Path $RootDir "engine-python"
    $EngineDst = Join-Path $TargetDir "engine-python"
    New-Item -ItemType Directory -Path $EngineDst -Force | Out-Null

    Get-ChildItem -Path $EngineSrc -File | Where-Object {
        $_.Extension -notin @(".pyc", ".pyo")
    } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $EngineDst $_.Name) -Force
    }

    $EnginePkgDst = Join-Path $EngineDst "aether_engine"
    New-Item -ItemType Directory -Path $EnginePkgDst -Force | Out-Null
    Get-ChildItem -Path (Join-Path $EngineSrc "aether_engine") -File | Where-Object {
        $_.Extension -notin @(".pyc", ".pyo")
    } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $EnginePkgDst $_.Name) -Force
    }
}

function Assert-PackageHygiene {
    param([string]$TargetDir)
    $ForbiddenDirs = Get-ChildItem -Path $TargetDir -Recurse -Directory -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -in @(".venv", "__pycache__", ".pytest_cache") -or $_.Name -like "*.egg-info"
    }
    if ($ForbiddenDirs) {
        throw "Release staging contains excluded directories: $($ForbiddenDirs.FullName -join ', ')"
    }
    $AudioFiles = Get-ChildItem -Path $TargetDir -Recurse -Include "*.mp3","*.m4a","*.flac","*.ogg","*.wav" -ErrorAction SilentlyContinue
    if ($AudioFiles) {
        throw "Release staging contains audio files: $($AudioFiles.FullName -join ', ')"
    }
}

# 1. Lightweight app-only update ZIP (consumed first by AppUpdater; preserves runtime\ and bin\)
Copy-AppCoreFiles -TargetDir $AppUpdateStageDir
Assert-PackageHygiene -TargetDir $AppUpdateStageDir
Compress-Archive -Path "$AppUpdateStageDir\*" -DestinationPath $AppUpdateZipPath -Force
Remove-Item $AppUpdateStageDir -Recurse -Force -ErrorAction SilentlyContinue

# 2. Full portable package ZIP (includes runtime\ and bin\ if prepared via prepare-runtime.ps1)
Copy-AppCoreFiles -TargetDir $StageDir

$RuntimeSrc = Join-Path $RootDir "runtime"
if (Test-Path (Join-Path $RuntimeSrc "python.exe")) {
    Copy-Item -Path $RuntimeSrc -Destination (Join-Path $StageDir "runtime") -Recurse -Force
    Get-ChildItem -Path (Join-Path $StageDir "runtime") -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq "__pycache__"
    } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}
$BinSrc = Join-Path $RootDir "bin"
if (Test-Path (Join-Path $BinSrc "yt-dlp.exe")) {
    $BinDst = Join-Path $StageDir "bin"
    New-Item -ItemType Directory -Path $BinDst -Force | Out-Null
    Copy-Item -Path (Join-Path $BinSrc "yt-dlp.exe") -Destination (Join-Path $BinDst "yt-dlp.exe") -Force
}

$ReadmeRelease = @"
$AppName v$Version (Windows x64)
==============================

Reproductor de musica hibrido de escritorio (local + streaming bajo demanda),
sin anuncios y sin inicio de sesion.

Estructura autonoma (sin winget ni pip):
  - runtime\  -> Python 3.12 embebido con ytmusicapi preinstalado
  - bin\      -> yt-dlp.exe independiente (actualizable bajo demanda o en segundo plano)
  - ui\       -> Interfaz WebView2
  - engine-python\ -> Codigo del motor local HTTP

Para generar o actualizar runtime\ y bin\ antes de empaquetar:
  powershell -ExecutionPolicy Bypass -File .\scripts\prepare-runtime.ps1

Actualizacion rapida:
  - El actualizador de la app prefiere $AppUpdateName.zip para reemplazar solo
    aether.exe, ui\ y engine-python\ sin tocar runtime\ ni bin\.

Datos de usuario:
  - Configuracion y playlists: %APPDATA%\$($Meta.windows.appDataFolder)\
  - Logs, cache WebView2 y actualizaciones: %LOCALAPPDATA%\$($Meta.windows.appDataFolder)\
"@
Set-Content -Path (Join-Path $StageDir "README-RELEASE.txt") -Value $ReadmeRelease -Encoding UTF8

Assert-PackageHygiene -TargetDir $StageDir
Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force

Write-Host "[$AppName] Release packages created:"
Write-Host "  Full Folder:    $StageDir"
Write-Host "  Full ZIP:       $ZipPath"
Write-Host "  App Update ZIP: $AppUpdateZipPath"
