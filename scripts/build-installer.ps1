param(
    [switch]$Rebuild,
    [switch]$AppOnly
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $RootDir "build"
$DistDir = Join-Path $RootDir "dist"
$CoreIncDir = Join-Path $RootDir "core-cpp\include"
$ExeSrc = Join-Path $BuildDir "aether.exe"
$LoaderSrc = Join-Path $BuildDir "WebView2Loader.dll"
$IconSrc = Join-Path $RootDir "core-cpp\resources\aether.ico"

# Synchronize brand/version headers from app-metadata.json
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "sync-metadata.ps1")
if ($LASTEXITCODE -ne 0) {
    throw "sync-metadata.ps1 failed with exit code $LASTEXITCODE"
}

if ($Rebuild -or (-not (Test-Path $ExeSrc)) -or (-not (Test-Path $LoaderSrc))) {
    Write-Host "[Aether] Compiling application binary first..."
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "build.ps1 failed with exit code $LASTEXITCODE"
    }
}

$StageDir = Join-Path $BuildDir "installer-stage"
$PayloadZip = Join-Path $BuildDir "aether-payload.zip"

if (Test-Path $StageDir) {
    Remove-Item $StageDir -Recurse -Force
}
if (Test-Path $PayloadZip) {
    Remove-Item $PayloadZip -Force
}
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null

# 1. Core executable, WebView2Loader.dll, and icon
Copy-Item -Path $ExeSrc -Destination (Join-Path $StageDir "aether.exe") -Force
Copy-Item -Path $LoaderSrc -Destination (Join-Path $StageDir "WebView2Loader.dll") -Force
Copy-Item -Path $IconSrc -Destination (Join-Path $StageDir "aether.ico") -Force

# 2. UI assets
Copy-Item -Path (Join-Path $RootDir "ui") -Destination (Join-Path $StageDir "ui") -Recurse -Force
$IncludeUmbraAssets = $true
if (-not $IncludeUmbraAssets) {
    Get-ChildItem -Path (Join-Path $StageDir "ui\assets") -Filter "umbreon-splash*" -ErrorAction SilentlyContinue | Remove-Item -Force
}

# 3. Python engine source (strictly no .venv / __pycache__ / pip during packaging)
$EngineSrc = Join-Path $RootDir "engine-python"
$EngineDst = Join-Path $StageDir "engine-python"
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

# Copy pre-existing engine-python\vendor only as legacy fallback (never run pip here)
$VendorSrc = Join-Path $EngineSrc "vendor"
if (Test-Path $VendorSrc) {
    Write-Host "[Aether] Copying pre-existing engine-python/vendor (legacy fallback)..."
    Copy-Item -Path $VendorSrc -Destination (Join-Path $EngineDst "vendor") -Recurse -Force
    Get-ChildItem -Path (Join-Path $EngineDst "vendor") -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq "__pycache__" -or $_.Name -like "*.dist-info"
    } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}

# 4. Bundle embedded Python runtime (runtime\) and standalone yt-dlp.exe (bin\) if prepared
if (-not $AppOnly) {
    $RuntimeSrc = Join-Path $RootDir "runtime"
    $BinSrc = Join-Path $RootDir "bin"
    if (Test-Path (Join-Path $RuntimeSrc "python.exe")) {
        Write-Host "[Aether] Bundling embedded Python runtime (runtime\)..."
        Copy-Item -Path $RuntimeSrc -Destination (Join-Path $StageDir "runtime") -Recurse -Force
        Get-ChildItem -Path (Join-Path $StageDir "runtime") -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
            $_.Name -eq "__pycache__"
        } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        Write-Warning "[Aether] runtime\python.exe not found. Installer will NOT be self-contained on a bare Windows 11 PC until you run scripts\prepare-runtime.ps1."
    }

    if (Test-Path (Join-Path $BinSrc "yt-dlp.exe")) {
        Write-Host "[Aether] Bundling standalone yt-dlp.exe (bin\)..."
        $BinDst = Join-Path $StageDir "bin"
        New-Item -ItemType Directory -Path $BinDst -Force | Out-Null
        Copy-Item -Path (Join-Path $BinSrc "yt-dlp.exe") -Destination (Join-Path $BinDst "yt-dlp.exe") -Force
    } else {
        Write-Warning "[Aether] bin\yt-dlp.exe not found. Run scripts\prepare-runtime.ps1 to bundle standalone yt-dlp.exe."
    }
} else {
    Write-Host "[Aether] -AppOnly enabled: excluding runtime\ and bin\ from payload."
}

# Hygiene check before compiling payload
$AudioFiles = Get-ChildItem -Path $StageDir -Recurse -Include "*.mp3","*.m4a","*.flac","*.ogg","*.wav" -ErrorAction SilentlyContinue
if ($AudioFiles) {
    throw "Installer stage contains audio files: $($AudioFiles.FullName -join ', ')"
}

# 5. Locate compiler & resource tools
$Gxx = Get-Command "g++" -ErrorAction SilentlyContinue
if (-not $Gxx -and (Test-Path "C:\msys64\ucrt64\bin\g++.exe")) {
    $env:PATH = "C:\msys64\ucrt64\bin;$env:PATH"
    $Gxx = Get-Command "g++" -ErrorAction SilentlyContinue
}
$Windres = Get-Command "windres" -ErrorAction SilentlyContinue
if (-not $Windres -and (Test-Path "C:\msys64\ucrt64\bin\windres.exe")) {
    $Windres = "C:\msys64\ucrt64\bin\windres.exe"
}
if (-not $Gxx -or -not $Windres) {
    throw "g++ or windres not found in PATH / C:\msys64\ucrt64\bin."
}
$GxxExe = if ($Gxx -is [string]) { $Gxx } else { $Gxx.Source }
$WindresExe = if ($Windres -is [string]) { $Windres } else { $Windres.Source }

$InstallerDir = Join-Path $RootDir "installer"
$UninstRc = Join-Path $InstallerDir "uninstall.rc"
$UninstCpp = Join-Path $InstallerDir "uninstallaether.cpp"
$UninstResObj = Join-Path $BuildDir "uninstall_res.o"
$UninstExe = Join-Path $BuildDir "uninstallaether.exe"

Write-Host "[Aether] Compiling uninstallaether.exe..."
& $WindresExe "-I$InstallerDir" $UninstRc -O coff -o $UninstResObj
if ($LASTEXITCODE -ne 0) {
    throw "windres failed for uninstall.rc with exit code $LASTEXITCODE"
}
& $GxxExe "-std=c++20" "-O2" "-Wall" "-Wextra" "-municode" "-mwindows" "-DUNICODE" "-D_UNICODE" `
    "-I$InstallerDir" "-I$CoreIncDir" $UninstCpp $UninstResObj "-o" $UninstExe `
    "-lgdiplus" "-lole32" "-luuid" "-lshell32" "-lgdi32" "-luser32" "-ladvapi32" "-static" "-static-libgcc" "-static-libstdc++"
if ($LASTEXITCODE -ne 0) {
    throw "Uninstaller compilation failed with exit code $LASTEXITCODE"
}
Copy-Item $UninstExe (Join-Path $StageDir "uninstallaether.exe") -Force

Write-Host "[Aether] Packing installer payload ($PayloadZip)..."
Compress-Archive -Path "$StageDir\*" -DestinationPath $PayloadZip -Force

$InstRc = Join-Path $InstallerDir "installer.rc"
$InstCpp = Join-Path $InstallerDir "installaether.cpp"
$InstResObj = Join-Path $BuildDir "installer_res.o"
$OutName = if ($AppOnly) { "installaether-app-only.exe" } else { "installaether.exe" }
$OutInstaller = Join-Path $DistDir $OutName

Write-Host "[Aether] Embedding payload & icon via windres..."
& $WindresExe "-I$InstallerDir" $InstRc -O coff -o $InstResObj
if ($LASTEXITCODE -ne 0) {
    throw "windres failed with exit code $LASTEXITCODE"
}

Write-Host "[Aether] Compiling dist\$OutName..."
& $GxxExe "-std=c++20" "-O2" "-Wall" "-Wextra" "-municode" "-mwindows" "-DUNICODE" "-D_UNICODE" `
    "-I$InstallerDir" "-I$CoreIncDir" $InstCpp $InstResObj "-o" $OutInstaller `
    "-lgdiplus" "-lole32" "-luuid" "-lshell32" "-lcomdlg32" "-lgdi32" "-luser32" "-ladvapi32" "-static" "-static-libgcc" "-static-libstdc++"
if ($LASTEXITCODE -ne 0) {
    throw "Installer compilation failed with exit code $LASTEXITCODE"
}

Remove-Item $StageDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "[Aether] Installer ready -> $OutInstaller ($([Math]::Round((Get-Item $OutInstaller).Length / 1MB, 2)) MB)"
