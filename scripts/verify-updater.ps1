$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Push-Location $RootDir
try {
    Write-Host "=== 1. Version consistency check (1.3.2) ===" -ForegroundColor Cyan
    $verFiles = @(
        @{ Path = "core-cpp\include\aether\version.hpp"; Pattern = 'kAppVersion = "1\.3\.2"' },
        @{ Path = "ui\js\state.js"; Pattern = 'currentVersion: "1\.3\.2"' },
        @{ Path = "ui\js\views\settingsView.js"; Pattern = '"1\.3\.2"' },
        @{ Path = "installer\installaether.cpp"; Pattern = 'L"DisplayVersion", L"1\.3\.2"' },
        @{ Path = "scripts\package-release.ps1"; Pattern = '\$Version = "1\.3\.2"' }
    )
    $verFailed = 0
    foreach ($vf in $verFiles) {
        $content = Get-Content -Path $vf.Path -Raw
        $ok = $content -match $vf.Pattern
        Write-Host ("  [{0}] {1}" -f ($(if ($ok) { "PASS" } else { "FAIL" }), $vf.Path))
        if (-not $ok) { $verFailed++ }
    }
    if ($verFailed -gt 0) {
        throw "Version mismatch detected in $verFailed file(s)."
    }

    Write-Host "`n=== 2. JS syntax check (node --check) ===" -ForegroundColor Cyan
    $jsFiles = Get-ChildItem -Path "ui\js" -Filter "*.js" -Recurse
    $jsFailed = 0
    foreach ($f in $jsFiles) {
        node --check $f.FullName 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  [FAIL] $($f.FullName)" -ForegroundColor Red
            $jsFailed++
        }
    }
    Write-Host "  ALL_JS_COUNT=$($jsFiles.Count) ALL_JS_FAILED=$jsFailed"
    if ($jsFailed -gt 0) {
        throw "JS syntax check failed for $jsFailed file(s)."
    }

    Write-Host "`n=== 3. What's New modal logic & live theme CSS check ===" -ForegroundColor Cyan
    $nodeTest = @'
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  CHANGELOG_ENTRIES,
  getChangelogForVersion,
  normalizeVersion,
  shouldShowWhatsNew,
} from "./ui/js/whatsNew.js";

assert.equal(normalizeVersion("v1.3"), "1.3.0");
assert.equal(normalizeVersion(" 1.3.0 "), "1.3.0");
assert.equal(normalizeVersion("V1.4.0-beta"), "1.4.0");
assert.ok(CHANGELOG_ENTRIES["1.3.2"]);
assert.ok(CHANGELOG_ENTRIES["1.3.1"]);
assert.ok(CHANGELOG_ENTRIES["1.3.0"]);
assert.equal(getChangelogForVersion("1.3.2").highlights.length, 3);
assert.ok(getChangelogForVersion("1.3.1").highlights.length >= 2);
assert.ok(getChangelogForVersion("1.3").highlights.length >= 3);

// Upgrading from 1.3.1 to 1.3.2 -> MUST open once
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.2", lastSeenVersion: "1.3.1", appUpdateStatus: "up_to_date" }), true);
// Re-open after dismissing 1.3.2 -> MUST NOT open
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.2", lastSeenVersion: "1.3.2", appUpdateStatus: "up_to_date" }), false);
// Upgrading from 1.3.0 to 1.3.1 -> MUST open once
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.1", lastSeenVersion: "1.3.0", appUpdateStatus: "up_to_date" }), true);
// Re-open after dismissing 1.3.1 -> MUST NOT open
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.1", lastSeenVersion: "1.3.1", appUpdateStatus: "up_to_date" }), false);

// First launch on 1.3.0 (never seen) -> MUST open
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.0", lastSeenVersion: "", appUpdateStatus: "up_to_date" }), true);
// Upgraded from 1.2.x -> MUST open
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.0", lastSeenVersion: "1.2.4", appUpdateStatus: "idle" }), true);
// Re-open after dismissing 1.3.0 -> MUST NOT open
assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.0", lastSeenVersion: "1.3.0", appUpdateStatus: "up_to_date" }), false);
// Failed / cancelled / active download -> MUST NOT open
for (const st of ["downloading", "installing", "error", "cancelled"]) {
  assert.equal(shouldShowWhatsNew({ currentVersion: "1.3.0", lastSeenVersion: "1.2.0", appUpdateStatus: st }), false);
}
// Future 1.4.0 after dismissing 1.3.0 -> MUST open again
assert.equal(shouldShowWhatsNew({ currentVersion: "1.4.0", lastSeenVersion: "1.3.0", appUpdateStatus: "up_to_date" }), true);

// CSS live theme adaptation check
const baseCss = fs.readFileSync("ui/styles/components.css", "utf8");
const classicCss = fs.readFileSync("ui/styles/classicShelf.css", "utf8");
assert.ok(baseCss.includes(".whats-new-backdrop") && baseCss.includes(".whats-new-sheet"));
assert.ok(classicCss.includes(':root[data-theme="classic-shelf"] .whats-new-sheet'));
assert.ok(classicCss.includes("papel-limpio.png") && classicCss.includes("papel-manchas.png"));
assert.ok(classicCss.includes("mix-blend-mode: multiply"));
console.log("  [PASS] whatsNew.js state transitions & CSS live theme adaptation");
'@
    $nodeTest | node --input-type=module -
    if ($LASTEXITCODE -ne 0) {
        throw "whatsNew.js Node verification failed."
    }

    Write-Host "`n=== 3b. Active /assets/... link integrity check ===" -ForegroundColor Cyan
    $uiFiles = Get-ChildItem -Path "ui" -Recurse -File -Include "*.js","*.css","*.html"
    $assetRefs = New-Object System.Collections.Generic.HashSet[string]
    foreach ($uf in $uiFiles) {
        $ut = Get-Content -Path $uf.FullName -Raw -ErrorAction SilentlyContinue
        if (-not $ut) { continue }
        foreach ($m in [regex]::Matches($ut, '/assets/[A-Za-z0-9_./-]+\.(?:png|jpe?g|svg|ico|webp)')) {
            [void]$assetRefs.Add($m.Value)
        }
    }
    $missingAssets = 0
    foreach ($ref in ($assetRefs | Sort-Object)) {
        $rel = $ref.TrimStart('/').Replace('/', '\')
        $full = Join-Path (Join-Path $RootDir "ui") $rel
        if ((Test-Path $full) -and ((Get-Item $full).Length -gt 0)) {
            Write-Host "  [PASS] $ref"
        } else {
            Write-Host "  [FAIL] MISSING/EMPTY: $ref" -ForegroundColor Red
            $missingAssets++
        }
    }
    Write-Host "  ASSET_REFS_COUNT=$($assetRefs.Count) MISSING_ASSETS=$missingAssets"
    if ($missingAssets -gt 0) {
        throw "Missing or empty UI assets detected: $missingAssets"
    }

    Write-Host "`n=== 4. Native self-test (semver, config persistence, updater terminal state) ===" -ForegroundColor Cyan
    $exePath = Join-Path $RootDir "build\aether.exe"
    if (-not (Test-Path $exePath)) {
        throw "build\aether.exe not found. Run scripts\build.ps1 first."
    }
    $stOut = Join-Path $env:TEMP "aether_selftest_out.txt"
    $stErr = Join-Path $env:TEMP "aether_selftest_err.txt"
    Remove-Item $stOut, $stErr -Force -ErrorAction SilentlyContinue
    $stProc = Start-Process -FilePath $exePath -ArgumentList "--self-test", "--no-update" -NoNewWindow -PassThru -Wait -RedirectStandardOutput $stOut -RedirectStandardError $stErr
    $selfCode = $stProc.ExitCode
    if (Test-Path $stOut) { Get-Content -Path $stOut | ForEach-Object { Write-Host "  $_" } }
    if (Test-Path $stErr) { Get-Content -Path $stErr | ForEach-Object { Write-Host "  [STDERR] $_" } }
    Remove-Item $stOut, $stErr -Force -ErrorAction SilentlyContinue
    if ($selfCode -ne 0) {
        throw "aether.exe --self-test failed with exit code $selfCode"
    }

    Write-Host "`n=== 5. Updater log tail ===" -ForegroundColor Cyan
    $logPath = Join-Path $env:LOCALAPPDATA "Aether\logs\updater.log"
    if (Test-Path $logPath) {
        Get-Content -Path $logPath -Tail 15 | ForEach-Object { Write-Host "  $_" }
    } else {
        Write-Host "  (No updater.log entries yet at $logPath)"
    }

    Write-Host "`n=== Manual 1.3.0 Release Verification Checklist ===" -ForegroundColor Yellow
    Write-Host "  [ ] 1. Test 1.2.x -> 1.3.0 detection: temporarily build with 1.2.0 or check GitHub v1.3.0 release response in updater.log (cmp=1)."
    Write-Host "  [ ] 2. Test download integrity: verify .part download, PE magic MZ check, and atomic rename in updater.log."
    Write-Host "  [ ] 3. Test error/cancel handling: disconnect network during download -> status=error/cancelled, .part deleted, What's New NOT shown."
    Write-Host "  [ ] 4. Test clean relaunch: verify installer waits on --wait-pid, replaces binaries without 'file in use', relaunches Aether, zero orphan processes."
    Write-Host "  [ ] 5. Test What's New modal: open first time in 1.3.0 -> displays; switch Base <-> classic-shelf live -> adapts parchment; click 'Entendido' -> never repeats on 1.3.0."
} finally {
    Pop-Location
}
