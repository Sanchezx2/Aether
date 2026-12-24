param(
    [string]$Version = "1.0.2903.40",
    [switch]$Force,
    [switch]$Upgrade,
    [switch]$SkipPython
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$LocalAetherDir = Join-Path $env:LOCALAPPDATA "Aether"
$LogsDir = Join-Path $LocalAetherDir "logs"
$BootstrapLog = Join-Path $LogsDir "bootstrap.log"
New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null

function Write-BootstrapLog {
    param([string]$Message)
    $ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    $line = "[$ts] $Message"
    Write-Host $Message
    Add-Content -Path $BootstrapLog -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
}

function Find-Python312 {
    try {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $launcherOut = & py -3.12 -c "import sys; print(sys.executable)" 2>$null
        $launcherExit = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
        if ($launcherExit -eq 0 -and $launcherOut) {
            $candidate = ($launcherOut | Select-Object -First 1).Trim()
            if ($candidate -and (Test-Path $candidate)) {
                return $candidate
            }
        }
    } catch {
        # Launcher not available
    }

    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"),
        (Join-Path $env:ProgramFiles "Python312\python.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Python312\python.exe"),
        "C:\Python312\python.exe"
    )
    foreach ($p in $candidates) {
        if ($p -and (Test-Path $p)) {
            return $p
        }
    }
    return $null
}

$DepsDir = Join-Path $RootDir ".deps\webview2"
$IncludeTarget = Join-Path $DepsDir "include\WebView2.h"
$LoaderTarget = Join-Path $DepsDir "x64\WebView2Loader.dll"

if ((-not $Force) -and (Test-Path $IncludeTarget) -and (Test-Path $LoaderTarget)) {
    Write-BootstrapLog "[Aether] WebView2 SDK ($Version) already present in .deps/webview2."
} else {
    Write-BootstrapLog "[Aether] Downloading Microsoft.Web.WebView2 v$Version from NuGet..."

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

        Write-BootstrapLog "[Aether] WebView2 SDK ready."
    }
    finally {
        if (Test-Path $TmpDir) {
            Remove-Item $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

if (-not $SkipPython) {
    $VenvDir = Join-Path $LocalAetherDir "venv"
    $VenvPy = Join-Path $VenvDir "Scripts\python.exe"

    Write-BootstrapLog "[Aether] Verifying Python 3.12 runtime..."
    $BasePy = Find-Python312
    if (-not $BasePy) {
        Write-BootstrapLog "[Aether] Python 3.12 not found. Installing via winget..."
        & winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements 2>&1 | ForEach-Object {
            Add-Content -Path $BootstrapLog -Value $_ -Encoding UTF8 -ErrorAction SilentlyContinue
        }
        $wingetCode = $LASTEXITCODE
        Write-BootstrapLog "[Aether] winget exited with code $wingetCode"
        $BasePy = Find-Python312
    }

    if (-not $BasePy) {
        $cmdPy = Get-Command "python" -ErrorAction SilentlyContinue
        if ($cmdPy -and $cmdPy.Source -notlike "*WindowsApps*") {
            $BasePy = $cmdPy.Source
        } elseif (Test-Path "C:\msys64\ucrt64\bin\python.exe") {
            $BasePy = "C:\msys64\ucrt64\bin\python.exe"
        }
    }

    if (-not $BasePy) {
        $msg = "Python 3.12 not found and automatic installation did not make it available. See $BootstrapLog"
        Write-BootstrapLog "[Aether] ERROR: $msg"
        throw $msg
    }

    $pyVer = (& $BasePy --version 2>&1 | Out-String).Trim()
    Write-BootstrapLog "[Aether] Using base interpreter: $BasePy ($pyVer)"

    if ($Force -and (Test-Path $VenvDir)) {
        Write-BootstrapLog "[Aether] Removing existing venv (-Force)..."
        Remove-Item $VenvDir -Recurse -Force
    }

    $VenvReady = $false
    if (Test-Path $VenvPy) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $VenvPy --version *> $null
        $venvCheckExit = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
        if ($venvCheckExit -eq 0) {
            $VenvReady = $true
        }
    }

    if (-not $VenvReady) {
        Write-BootstrapLog "[Aether] Creating isolated Python venv at $VenvDir..."
        & $BasePy -m venv $VenvDir
        if ($LASTEXITCODE -ne 0 -or (-not (Test-Path $VenvPy))) {
            $msg = "Failed to create Python venv at $VenvDir"
            Write-BootstrapLog "[Aether] ERROR: $msg"
            throw $msg
        }
    }

    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $VenvPy -m pip --version *> $null
    $pipCheckExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($pipCheckExit -ne 0) {
        Write-BootstrapLog "[Aether] Bootstrapping pip via ensurepip..."
        & $VenvPy -m ensurepip --upgrade
        if ($LASTEXITCODE -ne 0) {
            $msg = "ensurepip failed inside $VenvDir"
            Write-BootstrapLog "[Aether] ERROR: $msg"
            throw $msg
        }
    }

    $NeedInstall = $Force -or $Upgrade
    if (-not $NeedInstall) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $VenvPy -c "import pip, ytmusicapi, yt_dlp" *> $null
        $importCheckExit = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
        if ($importCheckExit -ne 0) {
            $NeedInstall = $true
        }
    }

    if ($NeedInstall) {
        Write-BootstrapLog "[Aether] Installing/upgrading pip, ytmusicapi, and yt-dlp in $VenvDir..."
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $VenvPy -m pip install --disable-pip-version-check --no-input --upgrade pip ytmusicapi yt-dlp 2>&1 | ForEach-Object {
            $line = $_.ToString()
            Write-Host $line
            Add-Content -Path $BootstrapLog -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
        }
        $pipInstallExit = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
        if ($pipInstallExit -ne 0) {
            $msg = "pip install --upgrade failed inside $VenvDir. See $BootstrapLog"
            Write-BootstrapLog "[Aether] ERROR: $msg"
            throw $msg
        }
    } else {
        Write-BootstrapLog "[Aether] Fast-path: pip, ytmusicapi, and yt-dlp already installed in $VenvDir (pass -Upgrade to update)."
    }

    Write-BootstrapLog "[Aether] Python runtime ready -> $VenvPy"
}
