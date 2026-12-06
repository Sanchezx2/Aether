param(
    [string]$Version = "1.0.2903.40",
    [switch]$Force,
    [switch]$SkipPython
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$DepsDir = Join-Path $RootDir ".deps\webview2"
$IncludeTarget = Join-Path $DepsDir "include\WebView2.h"
$LoaderTarget = Join-Path $DepsDir "x64\WebView2Loader.dll"

if ((-not $Force) -and (Test-Path $IncludeTarget) -and (Test-Path $LoaderTarget)) {
    Write-Host "[Aether] WebView2 SDK ($Version) already present in .deps/webview2."
} else {
    Write-Host "[Aether] Downloading Microsoft.Web.WebView2 v$Version from NuGet..."

    $TmpDir = Join-Path $RootDir ".deps\_tmp_wv2"
    if (Test-Path $TmpDir) {
        Remove-Item $TmpDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

    $ZipPath = Join-Path $TmpDir "Microsoft.Web.WebView2.$Version.zip"
    $NupkgUrl = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$Version"

    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $NupkgUrl -OutFile $ZipPath -UseBasicParsing

        $ExtractDir = Join-Path $TmpDir "pkg"
        Expand-Archive -Path $ZipPath -DestinationPath $ExtractDir -Force

        $SrcInclude = Join-Path $ExtractDir "build\native\include\WebView2.h"
        $SrcEnvOpts = Join-Path $ExtractDir "build\native\include\WebView2EnvironmentOptions.h"
        $SrcLoaderX64 = Join-Path $ExtractDir "build\native\x64\WebView2Loader.dll"
        $SrcLibX64 = Join-Path $ExtractDir "build\native\x64\WebView2Loader.dll.lib"
        $SrcStaticX64 = Join-Path $ExtractDir "build\native\x64\WebView2LoaderStatic.lib"

        if (-not (Test-Path $SrcInclude)) {
            throw "WebView2.h not found inside NuGet package at $SrcInclude"
        }
        if (-not (Test-Path $SrcLoaderX64)) {
            throw "x64 WebView2Loader.dll not found inside NuGet package at $SrcLoaderX64"
        }

        $DestIncludeDir = Join-Path $DepsDir "include"
        $DestX64Dir = Join-Path $DepsDir "x64"
        New-Item -ItemType Directory -Path $DestIncludeDir -Force | Out-Null
        New-Item -ItemType Directory -Path $DestX64Dir -Force | Out-Null

        Copy-Item -Path $SrcInclude -Destination $IncludeTarget -Force
        if (Test-Path $SrcEnvOpts) {
            Copy-Item -Path $SrcEnvOpts -Destination (Join-Path $DestIncludeDir "WebView2EnvironmentOptions.h") -Force
        }
        Copy-Item -Path $SrcLoaderX64 -Destination $LoaderTarget -Force
        if (Test-Path $SrcLibX64) {
            Copy-Item -Path $SrcLibX64 -Destination (Join-Path $DestX64Dir "WebView2Loader.dll.lib") -Force
        }
        if (Test-Path $SrcStaticX64) {
            Copy-Item -Path $SrcStaticX64 -Destination (Join-Path $DestX64Dir "WebView2LoaderStatic.lib") -Force
        }

        Write-Host "[Aether] WebView2 SDK ready:"
        Write-Host "  Header: $IncludeTarget"
        Write-Host "  Loader: $LoaderTarget"
    }
    finally {
        if (Test-Path $TmpDir) {
            Remove-Item $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

if (-not $SkipPython) {
    $EngineDir = Join-Path $RootDir "engine-python"
    $VenvDir = Join-Path $EngineDir ".venv"
    $ReqFile = Join-Path $EngineDir "requirements.txt"

    $BasePy = Get-Command "python" -ErrorAction SilentlyContinue
    if (-not $BasePy -and (Test-Path "C:\msys64\ucrt64\bin\python.exe")) {
        $BasePy = Get-Command "C:\msys64\ucrt64\bin\python.exe"
    }
    if (-not $BasePy) {
        throw "python executable not found. Install Python 3.11+ to bootstrap engine-python/.venv."
    }

    if ($Force -and (Test-Path $VenvDir)) {
        Remove-Item $VenvDir -Recurse -Force
    }

    if (-not (Test-Path $VenvDir)) {
        Write-Host "[Aether] Creating Python virtual environment in engine-python/.venv..."
        & $BasePy.Source -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to create Python venv at $VenvDir"
        }
    }

    $VenvPyWin = Join-Path $VenvDir "Scripts\python.exe"
    $VenvPyPosix = Join-Path $VenvDir "bin\python.exe"
    $VenvPy = if (Test-Path $VenvPyWin) { $VenvPyWin } elseif (Test-Path $VenvPyPosix) { $VenvPyPosix } else { $null }
    if (-not $VenvPy) {
        throw "Venv python interpreter not found in $VenvDir (checked Scripts\python.exe and bin\python.exe)"
    }

    & $VenvPy -m pip --version 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[Aether] Bootstrapping pip inside engine-python/.venv via ensurepip..."
        & $VenvPy -m ensurepip --upgrade
        if ($LASTEXITCODE -ne 0) {
            throw "ensurepip failed inside $VenvDir"
        }
    }

    Write-Host "[Aether] Installing engine-python dependencies into .venv..."
    & $VenvPy -m pip install --upgrade -r $ReqFile
    if ($LASTEXITCODE -ne 0) {
        throw "pip install failed for $ReqFile"
    }
    Write-Host "[Aether] Python engine venv ready -> $VenvPy"
}
