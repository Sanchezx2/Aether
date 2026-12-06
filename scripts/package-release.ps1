param(
    [string]$Version = "0.3.0",
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $RootDir "build"
$ExeSrc = Join-Path $BuildDir "aether.exe"
$LoaderSrc = Join-Path $BuildDir "WebView2Loader.dll"

if ($Rebuild -or (-not (Test-Path $ExeSrc)) -or (-not (Test-Path $LoaderSrc))) {
    Write-Host "[Aether] Building release binaries..."
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "Build failed with exit code $LASTEXITCODE"
    }
}

$DistRoot = Join-Path $RootDir "dist"
$PackageName = "Aether-v$Version-win-x64"
$StageDir = Join-Path $DistRoot $PackageName
$ZipPath = Join-Path $DistRoot "$PackageName.zip"

if (Test-Path $StageDir) {
    Remove-Item $StageDir -Recurse -Force
}
if (Test-Path $ZipPath) {
    Remove-Item $ZipPath -Force
}

New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

# 1. Core executable & WebView2Loader.dll
Copy-Item -Path $ExeSrc -Destination (Join-Path $StageDir "aether.exe") -Force
Copy-Item -Path $LoaderSrc -Destination (Join-Path $StageDir "WebView2Loader.dll") -Force

# 2. UI assets
Copy-Item -Path (Join-Path $RootDir "ui") -Destination (Join-Path $StageDir "ui") -Recurse -Force

# 3. Python engine (source files only, strictly excluding .venv & caches)
$EngineSrc = Join-Path $RootDir "engine-python"
$EngineDst = Join-Path $StageDir "engine-python"
New-Item -ItemType Directory -Path $EngineDst -Force | Out-Null

Get-ChildItem -Path $EngineSrc -File | Where-Object {
    $_.Extension -notin @(".pyc", ".pyo")
} | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $EngineDst $_.Name) -Force
}

$EnginePkgSrc = Join-Path $EngineSrc "aether_engine"
$EnginePkgDst = Join-Path $EngineDst "aether_engine"
New-Item -ItemType Directory -Path $EnginePkgDst -Force | Out-Null
Get-ChildItem -Path $EnginePkgSrc -File | Where-Object {
    $_.Extension -notin @(".pyc", ".pyo")
} | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $EnginePkgDst $_.Name) -Force
}

# 4. Bootstrap helper script
$ScriptsDst = Join-Path $StageDir "scripts"
New-Item -ItemType Directory -Path $ScriptsDst -Force | Out-Null
Copy-Item -Path (Join-Path $RootDir "scripts\bootstrap-deps.ps1") -Destination (Join-Path $ScriptsDst "bootstrap-deps.ps1") -Force

# 5. Quick-start release README
$ReadmeRelease = @"
Aether v$Version (Windows x64)
==============================

Reproductor de musica hibrido de escritorio (local + streaming bajo demanda),
sin anuncios y sin inicio de sesion.

Requisitos:
  1. Windows 10/11 x64 con Microsoft Edge WebView2 Runtime (incluido por defecto en Windows 11).
  2. Opcional para funciones remotas (busqueda, letras, similares, streaming y descargas):
     - Python 3.11+ en PATH
     - yt-dlp y ffmpeg en PATH (o yt-dlp en %LOCALAPPDATA%\Aether\bin)
     - Instalar dependencias Python del motor:
       powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap-deps.ps1

Uso:
  - Ejecuta aether.exe directamente.
  - Tus configuraciones y playlists hibridas se guardan en: %APPDATA%\Aether\
  - Tus caches de WebView2 y logs se guardan en: %LOCALAPPDATA%\Aether\
"@
Set-Content -Path (Join-Path $StageDir "README-RELEASE.txt") -Value $ReadmeRelease -Encoding UTF8

# 6. Hygiene check before zipping
$ForbiddenDirs = Get-ChildItem -Path $StageDir -Recurse -Directory -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -in @(".venv", "__pycache__", ".pytest_cache") -or $_.Name -like "*.egg-info"
}
if ($ForbiddenDirs) {
    throw "Release staging contains excluded directories: $($ForbiddenDirs.FullName -join ', ')"
}

$AudioFiles = Get-ChildItem -Path $StageDir -Recurse -Include "*.mp3","*.m4a","*.flac","*.ogg","*.wav" -ErrorAction SilentlyContinue
if ($AudioFiles) {
    throw "Release staging contains audio files: $($AudioFiles.FullName -join ', ')"
}

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force

Write-Host "[Aether] Release package created:"
Write-Host "  Folder: $StageDir"
Write-Host "  ZIP:    $ZipPath"
