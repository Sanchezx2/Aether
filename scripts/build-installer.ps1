param(
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $RootDir "build"
$DistDir = Join-Path $RootDir "dist"
$ExeSrc = Join-Path $BuildDir "aether.exe"
$LoaderSrc = Join-Path $BuildDir "WebView2Loader.dll"
$IconSrc = Join-Path $RootDir "core-cpp\resources\aether.ico"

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

# 3. Python engine source + vendored pure-Python packages (no .venv / __pycache__)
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

# Vendor Python dependencies cleanly into engine-python/vendor for zero-venv installs
$VendorDst = Join-Path $EngineDst "vendor"
$VenvPyWin = Join-Path $EngineSrc ".venv\Scripts\python.exe"
$VenvPyPosix = Join-Path $EngineSrc ".venv\bin\python.exe"
$PyExe = if (Test-Path $VenvPyWin) { $VenvPyWin } elseif (Test-Path $VenvPyPosix) { $VenvPyPosix } else { $null }
if (-not $PyExe) {
    $cmdPy = Get-Command python -ErrorAction SilentlyContinue
    if ($cmdPy) { $PyExe = $cmdPy.Source }
}

if ($PyExe) {
    Write-Host "[Aether] Copying runtime Python dependencies into engine-python/vendor..."
    $SitePackages = & $PyExe -c "import sysconfig; print(sysconfig.get_paths()['purelib'])"
    $ReqFile = Join-Path $EngineSrc "requirements.txt"
    $TempVendor = Join-Path $BuildDir "_vendor_tmp"
    if (Test-Path $TempVendor) { Remove-Item $TempVendor -Recurse -Force }
    New-Item -ItemType Directory -Path $TempVendor -Force | Out-Null

    & $PyExe -m pip install --no-input --disable-pip-version-check --quiet --target $TempVendor -r $ReqFile
    if ($LASTEXITCODE -ne 0) {
        if ($SitePackages -and (Test-Path $SitePackages)) {
            Copy-Item -Path $SitePackages -Destination $VendorDst -Recurse -Force
        } else {
            throw "Failed to prepare Python vendor dependencies."
        }
    } else {
        Move-Item -Path $TempVendor -Destination $VendorDst -Force
    }

    # Strip caches and dist-info clutter from vendor
    Get-ChildItem -Path $VendorDst -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq "__pycache__" -or $_.Name -like "*.dist-info" -or $_.Name -eq "bin"
    } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    Get-ChildItem -Path $VendorDst -Recurse -File -Include "*.pyc","*.pyo" -Force -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}

# Hygiene check before compiling payload
$AudioFiles = Get-ChildItem -Path $StageDir -Recurse -Include "*.mp3","*.m4a","*.flac","*.ogg","*.wav" -ErrorAction SilentlyContinue
if ($AudioFiles) {
    throw "Installer stage contains audio files: $($AudioFiles.FullName -join ', ')"
}

# 4. Locate compiler & resource tools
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
    "-I$InstallerDir" $UninstCpp $UninstResObj "-o" $UninstExe `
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
$OutInstaller = Join-Path $DistDir "installaether.exe"

Write-Host "[Aether] Embedding payload & icon via windres..."
& $WindresExe "-I$InstallerDir" $InstRc -O coff -o $InstResObj
if ($LASTEXITCODE -ne 0) {
    throw "windres failed with exit code $LASTEXITCODE"
}

Write-Host "[Aether] Compiling dist\installaether.exe..."
& $GxxExe "-std=c++20" "-O2" "-Wall" "-Wextra" "-municode" "-mwindows" "-DUNICODE" "-D_UNICODE" `
    "-I$InstallerDir" $InstCpp $InstResObj "-o" $OutInstaller `
    "-lgdiplus" "-lole32" "-luuid" "-lshell32" "-lcomdlg32" "-lgdi32" "-luser32" "-ladvapi32" "-static" "-static-libgcc" "-static-libstdc++"
if ($LASTEXITCODE -ne 0) {
    throw "Installer compilation failed with exit code $LASTEXITCODE"
}

Remove-Item $StageDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "[Aether] Installer ready -> $OutInstaller ($([Math]::Round((Get-Item $OutInstaller).Length / 1MB, 2)) MB)"
