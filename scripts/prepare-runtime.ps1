<#
.SYNOPSIS
  Prepares the standalone embedded Python runtime (runtime\) and standalone
  yt-dlp.exe binary (bin\) so Aether installers work offline on a clean
  Windows 11 machine without winget or pip during installation.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\prepare-runtime.ps1
  powershell -ExecutionPolicy Bypass -File scripts\prepare-runtime.ps1 -Force
  powershell -ExecutionPolicy Bypass -File scripts\prepare-runtime.ps1 -SkipPython
  powershell -ExecutionPolicy Bypass -File scripts\prepare-runtime.ps1 -SkipYtDlp
#>
param(
    [string]$PythonVersion = "3.12.8",
    [switch]$Force,
    [switch]$SkipPython,
    [switch]$SkipYtDlp
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $RootDir "runtime"
$BinDir = Join-Path $RootDir "bin"
$EngineDir = Join-Path $RootDir "engine-python"
$ReqFile = Join-Path $EngineDir "requirements.txt"
$WorkDir = Join-Path $RootDir "build\_prepare-runtime"

if (Test-Path $WorkDir) { Remove-Item $WorkDir -Recurse -Force }
New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null

function Resolve-BuilderPython {
    $venvWin = Join-Path $EngineDir ".venv\Scripts\python.exe"
    if (Test-Path $venvWin) { return $venvWin }
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $out = & py -3.12 -c "import sys; print(sys.executable)" 2>$null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prev
        if ($code -eq 0 -and $out) {
            $cand = ($out | Select-Object -First 1).Trim()
            if ($cand -and (Test-Path $cand)) { return $cand }
        }
    } catch {}
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notlike "*WindowsApps*") { return $cmd.Source }
    return $null
}

try {
    if (-not $SkipPython) {
        $PyExeDst = Join-Path $RuntimeDir "python.exe"
        if ((-not $Force) -and (Test-Path $PyExeDst)) {
            Write-Host "[Runtime] Embedded Python already present at $RuntimeDir (use -Force to rebuild)."
        } else {
            Write-Host "[Runtime] Downloading Python $PythonVersion embeddable (amd64)..."
            $ZipName = "python-$PythonVersion-embed-amd64.zip"
            $PyUrl = "https://www.python.org/ftp/python/$PythonVersion/$ZipName"
            $PyZip = Join-Path $WorkDir $ZipName
            Invoke-WebRequest -Uri $PyUrl -OutFile $PyZip -UseBasicParsing

            if (Test-Path $RuntimeDir) { Remove-Item $RuntimeDir -Recurse -Force }
            New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
            Expand-Archive -Path $PyZip -DestinationPath $RuntimeDir -Force

            # Configure python3XX._pth to expose Lib\site-packages, ..\engine-python and site
            $PthFile = Get-ChildItem -Path $RuntimeDir -Filter "python*._pth" | Select-Object -First 1
            if ($PthFile) {
                $verCompact = ($PythonVersion -split '\.')[0..1] -join ''
                $pthLines = @(
                    "python$verCompact.zip",
                    ".",
                    "Lib\site-packages",
                    "..\engine-python",
                    "import site"
                )
                Set-Content -Path $PthFile.FullName -Value ($pthLines -join "`r`n") -Encoding ASCII
                Write-Host "[Runtime] Configured $($PthFile.Name)."
            }

            $SitePkgs = Join-Path $RuntimeDir "Lib\site-packages"
            New-Item -ItemType Directory -Path $SitePkgs -Force | Out-Null

            # Filter out yt-dlp from Python requirements because we ship standalone bin\yt-dlp.exe
            $FilteredReq = Join-Path $WorkDir "requirements-runtime.txt"
            $rawReqs = Get-Content -Path $ReqFile -Encoding UTF8
            $filtered = $rawReqs | Where-Object {
                $line = $_.Trim()
                $line -ne "" -and ($line -notmatch '^yt-dlp(\b|==|>=|<=|~=|!=)')
            }
            Set-Content -Path $FilteredReq -Value $filtered -Encoding UTF8

            $BuilderPy = Resolve-BuilderPython
            if (-not $BuilderPy) {
                throw "A build-host Python with pip is required on the developer machine to populate runtime\Lib\site-packages."
            }

            Write-Host "[Runtime] Installing Python packages (ytmusicapi + deps) into runtime\Lib\site-packages..."
            & $BuilderPy -m pip install --no-input --disable-pip-version-check --upgrade `
                --target $SitePkgs `
                --platform win_amd64 --python-version "3.12" --only-binary=:all: `
                -r $FilteredReq
            if ($LASTEXITCODE -ne 0) {
                Write-Host "[Runtime] Retrying pip target install without binary-only restriction..."
                & $BuilderPy -m pip install --no-input --disable-pip-version-check --upgrade `
                    --target $SitePkgs -r $FilteredReq
                if ($LASTEXITCODE -ne 0) {
                    throw "Failed to install runtime Python dependencies (exit $LASTEXITCODE)."
                }
            }

            # Strip caches, dist-info and scripts to keep package compact
            Get-ChildItem -Path $SitePkgs -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
                $_.Name -eq "__pycache__" -or $_.Name -like "*.dist-info" -or $_.Name -eq "bin" -or $_.Name -eq "Scripts"
            } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
            Get-ChildItem -Path $SitePkgs -Recurse -File -Include "*.pyc","*.pyo" -Force -ErrorAction SilentlyContinue |
                Remove-Item -Force -ErrorAction SilentlyContinue

            # Quick import smoke test using the embedded interpreter itself
            Write-Host "[Runtime] Verifying embedded Python imports..."
            & $PyExeDst -c "import ytmusicapi; print('ytmusicapi OK:', getattr(ytmusicapi, '__version__', 'installed'))"
            if ($LASTEXITCODE -ne 0) {
                throw "Embedded runtime verification failed for ytmusicapi."
            }
        }
    }

    if (-not $SkipYtDlp) {
        New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
        $YtDlpDst = Join-Path $BinDir "yt-dlp.exe"
        if ((-not $Force) -and (Test-Path $YtDlpDst)) {
            Write-Host "[Runtime] Standalone yt-dlp.exe already present at $YtDlpDst (use -Force to update)."
        } else {
            Write-Host "[Runtime] Downloading latest standalone yt-dlp.exe..."
            $YtUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
            $YtTmp = Join-Path $WorkDir "yt-dlp.exe"
            Invoke-WebRequest -Uri $YtUrl -OutFile $YtTmp -UseBasicParsing

            $bytes = [System.IO.File]::ReadAllBytes($YtTmp)
            if ($bytes.Length -lt 1000000 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) {
                throw "Downloaded yt-dlp.exe failed size/MZ header verification."
            }
            Copy-Item -Path $YtTmp -Destination $YtDlpDst -Force
        }
        $ytVer = & $YtDlpDst --version
        Write-Host "[Runtime] Standalone yt-dlp.exe ready -> $ytVer"
    }

    Write-Host "[Runtime] Complete. scripts\build-installer.ps1 will automatically bundle runtime\ and bin\."
} finally {
    if (Test-Path $WorkDir) {
        Remove-Item $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
