import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

function fixture(t) {
  const temporary = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(temporary, "hermes-emulator-")));
  assert.equal(dirname(root), temporary);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, "tools", "android");
  mkdirSync(scripts, { recursive: true });
  return { root, scripts };
}

function runPowerShell(script, ...args) {
  const result = spawnSync("pwsh", ["-NoProfile", "-File", script, ...args], {
    encoding: "utf8",
    timeout: 25_000,
  });
  if (result.error) throw result.error;
  return result;
}

function runCleanup(t, failShutdown) {
  const { root, scripts } = fixture(t);
  copyFileSync(new URL("cleanup.ps1", import.meta.url), join(scripts, "cleanup.ps1"));

  writeFileSync(
    join(root, "adb.ps1"),
    `
if ($args -contains 'devices') {
    'physical-device device'
    if (-not $state.KillRequested) {
        "$serial offline"
    } else {
        $state.Polls++
        if ($state.Polls -eq 2) { $listener.Stop() }
    }
    exit 0
}
if ((($args | Select-Object -Last 4) -join ' ') -ne "-s $serial emu kill") { exit 99 }
if ($failShutdown) { exit 1 }
$state.KillRequested = $true
exit 0
`,
  );
  const harness = join(root, "run.ps1");
  writeFileSync(
    harness,
    `
$ErrorActionPreference = 'Stop'
$env:ANDROID_HOME = $null
$env:ANDROID_SDK_ROOT = $null
function Get-Command { @{Source = (Join-Path $PSScriptRoot 'adb.ps1')} }
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$serial = 'emulator-' + $listener.LocalEndpoint.Port
$state = @{KillRequested = $false; Polls = 0}
$failShutdown = $${failShutdown}
try {
    & (Join-Path $PSScriptRoot 'tools/android/cleanup.ps1') -EmulatorSerial $serial
    if ($state.Polls -lt 2) { throw 'Cleanup returned before the emulator console closed.' }
} finally { $listener.Stop() }
`,
  );
  return runPowerShell(harness);
}

test("waits for the exact emulator console to close after adb disconnects", (t) => {
  const result = runCleanup(t, false);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Verified shutdown of emulator-/);
});

test("fails when adb rejects shutdown and the emulator is still running", (t) => {
  const result = runCleanup(t, true);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Could not stop emulator/);
  assert.doesNotMatch(result.stdout, /Verified shutdown/);
});

test(
  "APK publishing leaves no staging file on success or failure",
  {
    skip: process.platform !== "win32",
  },
  (t) => {
    const { root, scripts } = fixture(t);
    const script = join(scripts, "build.ps1");
    copyFileSync(new URL("build.ps1", import.meta.url), script);
    writeFileSync(join(scripts, "env.ps1"), "");
    const android = join(root, "app", "android");
    const input = join(android, "app", "build", "outputs", "apk", "release");
    const manifest = join(android, "app", "src", "main");
    mkdirSync(input, { recursive: true });
    mkdirSync(manifest, { recursive: true });
    writeFileSync(join(android, "gradlew.bat"), "@exit /b 0\r\n");
    writeFileSync(join(input, "app-release.apk"), "fixture");
    writeFileSync(
      join(manifest, "AndroidManifest.xml"),
      `
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.RECORD_AUDIO" />
</manifest>`,
    );
    const artifacts = join(root, ".artifacts");
    const output = join(artifacts, "hermes-mobile-preview.apk");

    const published = runPowerShell(script, "-SkipPrebuild", "-Variant", "Preview");
    assert.equal(published.status, 0, published.stderr);
    assert.equal(readFileSync(output, "utf8"), "fixture");
    assert.deepEqual(
      readdirSync(artifacts).filter((file) => file.endsWith(".tmp")),
      [],
    );

    rmSync(output);
    mkdirSync(output);
    const blocked = runPowerShell(script, "-SkipPrebuild", "-Variant", "Preview");
    assert.equal(blocked.status, 1);
    assert.doesNotMatch(blocked.stdout, /Built /);
    assert.deepEqual(
      readdirSync(artifacts).filter((file) => file.endsWith(".tmp")),
      [],
    );
  },
);
