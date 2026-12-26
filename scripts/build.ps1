param(
    [switch]$Clean,
    [switch]$Debug
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $RootDir "build"
$DepsInclude = Join-Path $RootDir ".deps\webview2\include\WebView2.h"
$DepsLoader = Join-Path $RootDir ".deps\webview2\x64\WebView2Loader.dll"

# Keep C++ and UI brand/version metadata synchronized from app-metadata.json
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "sync-metadata.ps1")
if ($LASTEXITCODE -ne 0) {
    throw "sync-metadata.ps1 failed with exit code $LASTEXITCODE"
}

if (-not ((Test-Path $DepsInclude) -and (Test-Path $DepsLoader))) {
    Write-Host "[Aether] Bootstrapping WebView2 dependencies..."
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "bootstrap-deps.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "bootstrap-deps.ps1 failed with exit code $LASTEXITCODE"
    }
}

if ($Clean -and (Test-Path $BuildDir)) {
    Remove-Item $BuildDir -Recurse -Force
}
New-Item -ItemType Directory -Path $BuildDir -Force | Out-Null

$Gxx = Get-Command "g++" -ErrorAction SilentlyContinue
if (-not $Gxx -and (Test-Path "C:\msys64\ucrt64\bin\g++.exe")) {
    $env:PATH = "C:\msys64\ucrt64\bin;$env:PATH"
    $Gxx = Get-Command "g++" -ErrorAction SilentlyContinue
}

if (-not $Gxx) {
    throw "g++ compiler not found. Install MSYS2 UCRT64 toolchain or CMake/MSVC."
}

$CoreSrcDir = Join-Path $RootDir "core-cpp\src"
$CoreIncDir = Join-Path $RootDir "core-cpp\include"
$CoreResDir = Join-Path $RootDir "core-cpp\resources"
$Wv2IncDir = Join-Path $RootDir ".deps\webview2\include"

$Sources = Get-ChildItem -Path $CoreSrcDir -Filter "*.cpp" | Sort-Object Name | Select-Object -ExpandProperty FullName
if ($Sources.Count -eq 0) {
    throw "No .cpp source files found in $CoreSrcDir"
}

$IconPath = Join-Path $CoreResDir "aether.ico"
$RcPath = Join-Path $CoreResDir "aether.rc"
if (-not (Test-Path $IconPath)) {
    Write-Host "[Aether] Generating multi-resolution icon..."
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "generate-icon.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "generate-icon.ps1 failed with exit code $LASTEXITCODE"
    }
}

$ResObj = Join-Path $BuildDir "aether_res.o"
$Windres = Get-Command "windres" -ErrorAction SilentlyContinue
if (-not $Windres -and (Test-Path "C:\msys64\ucrt64\bin\windres.exe")) {
    $Windres = Get-Command "C:\msys64\ucrt64\bin\windres.exe"
}
if (-not $Windres) {
    throw "windres.exe not found; cannot embed aether.ico resource."
}

Write-Host "[Aether] Compiling Windows icon resource ($RcPath)..."
& $Windres.Source "-I$CoreResDir" "-I$CoreIncDir" $RcPath -O coff -o $ResObj
if ($LASTEXITCODE -ne 0) {
    throw "windres failed with exit code $LASTEXITCODE"
}

$OptFlag = if ($Debug) { "-g" } else { "-O2" }
$OutExe = Join-Path $BuildDir "aether.exe"

$ArgsList = @(
    "-std=c++20",
    $OptFlag,
    "-Wall",
    "-Wextra",
    "-municode",
    "-mwindows",
    "-DUNICODE",
    "-D_UNICODE",
    "-DWIN32_LEAN_AND_MEAN",
    "-DNOMINMAX",
    "-I$CoreIncDir",
    "-I$Wv2IncDir"
) + $Sources + @($ResObj) + @(
    "-o", $OutExe,
    "-lws2_32",
    "-lwinhttp",
    "-lole32",
    "-loleaut32",
    "-luuid",
    "-lshell32",
    "-lshlwapi",
    "-ldwmapi",
    "-lcomctl32",
    "-lbcrypt",
    "-ladvapi32",
    "-static",
    "-static-libgcc",
    "-static-libstdc++"
)

Write-Host "[Aether] Compiling core-cpp with $($Gxx.Source)..."
& $Gxx.Source @ArgsList
if ($LASTEXITCODE -ne 0) {
    throw "Compilation failed with exit code $LASTEXITCODE"
}

Copy-Item -Path $DepsLoader -Destination (Join-Path $BuildDir "WebView2Loader.dll") -Force
Write-Host "[Aether] Build succeeded -> $OutExe"
