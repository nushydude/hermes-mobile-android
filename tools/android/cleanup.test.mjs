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
  // PowerShell gives long names, and the temporary folder can have a short one.
  const temporary = realpathSync.native(tmpdir());
  const root = realpathSync.native(mkdtempSync(join(temporary, "hermes-emulator-")));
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
    writeFileSync(join(scripts, "prebuild.mjs"), "process.exit(0);");
    writeFileSync(join(scripts, "env.ps1"), "");
    const android = join(root, "app", "android");
    const input = join(android, "app", "build", "outputs", "apk", "debug");
    const manifest = join(android, "app", "src", "main");
    mkdirSync(input, { recursive: true });
    mkdirSync(manifest, { recursive: true });
    writeFileSync(join(android, "gradlew.bat"), "@exit /b 0\r\n");
    writeFileSync(join(input, "app-debug.apk"), "fixture");
    writeFileSync(
      join(manifest, "AndroidManifest.xml"),
      `
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.RECORD_AUDIO" />
</manifest>`,
    );
    const artifacts = join(root, ".artifacts");
    const output = join(artifacts, "hermes-mobile-development.apk");

    const published = runPowerShell(script, "-SkipPrebuild", "-Variant", "Debug");
    assert.equal(published.status, 0, published.stderr);
    assert.equal(readFileSync(output, "utf8"), "fixture");
    assert.deepEqual(
      readdirSync(artifacts).filter((file) => file.endsWith(".tmp")),
      [],
    );

    rmSync(output);
    mkdirSync(output);
    const blocked = runPowerShell(script, "-SkipPrebuild", "-Variant", "Debug");
    assert.equal(blocked.status, 1);
    assert.doesNotMatch(blocked.stdout, /Built /);
    assert.deepEqual(
      readdirSync(artifacts).filter((file) => file.endsWith(".tmp")),
      [],
    );
  },
);

test(
  "Preview checks the staged APK before replacing an existing one",
  { skip: process.platform !== "win32" },
  (t) => {
    const { root, scripts } = fixture(t);
    const keyRoot = mkdtempSync(join(realpathSync(tmpdir()), "hermes-test-key-"));
    t.after(() => rmSync(keyRoot, { recursive: true, force: true }));
    const key = join(keyRoot, "fixture.keystore");
    writeFileSync(key, "synthetic");
    copyFileSync(new URL("build.ps1", import.meta.url), join(scripts, "build.ps1"));
    writeFileSync(join(scripts, "prebuild.mjs"), "process.exit(0);");
    writeFileSync(join(scripts, "env.ps1"), "");
    const android = join(root, "app", "android");
    const outputDir = join(android, "app", "build", "outputs", "apk", "release");
    const manifestDir = join(android, "app", "src", "main");
    mkdirSync(outputDir, { recursive: true });
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(join(android, "gradlew.bat"), "@exit /b 0\r\n");
    writeFileSync(
      join(android, "app", "build.gradle"),
      "// Hermes Mobile: protected preview signing",
    );
    writeFileSync(join(outputDir, "app-release.apk"), "new");
    writeFileSync(
      join(manifestDir, "AndroidManifest.xml"),
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.RECORD_AUDIO" /></manifest>',
    );
    const fingerprint = "a".repeat(64);
    const check = (condition) =>
      writeFileSync(
        join(scripts, "check-apk.ps1"),
        `param([string]$ApkPath, [string]$ExpectedSignerSha256)
$new = (Get-Content -LiteralPath $ApkPath -Raw) -eq 'new'
if (-not ($new -and $ExpectedSignerSha256 -eq '${fingerprint}' -and ${condition})) { throw 'Refused' }`,
      );
    const artifacts = join(root, ".artifacts");
    mkdirSync(artifacts);
    const output = join(artifacts, "hermes-mobile-preview.apk");
    writeFileSync(output, "old");
    const args = [
      "-SkipPrebuild",
      "-Variant",
      "Preview",
      "-PreviewKeystorePath",
      key,
      "-ExpectedPreviewSignerSha256",
      fingerprint,
    ];
    check("$false");
    const refused = runPowerShell(join(scripts, "build.ps1"), ...args);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /Refused/);
    assert.equal(readFileSync(output, "utf8"), "old");
    check("$true");
    const published = runPowerShell(join(scripts, "build.ps1"), ...args);
    assert.equal(published.status, 0, published.stderr);
    assert.equal(readFileSync(output, "utf8"), "new");
    assert.deepEqual(
      readdirSync(artifacts).filter((name) => name.endsWith(".tmp")),
      [],
    );
  },
);

test(
  "the APK check needs a valid signature, and hands over the certificate, file list and classes",
  { skip: process.platform !== "win32" },
  (t) => {
    const { root, scripts } = fixture(t);
    copyFileSync(new URL("check-apk.ps1", import.meta.url), join(scripts, "check-apk.ps1"));
    const sdk = join(root, ".toolchain", "android-sdk");
    mkdirSync(join(root, ".toolchain", "java"), { recursive: true });
    const quoted = (path) => `'${path.replaceAll("'", "''")}'`;
    writeFileSync(
      join(scripts, "env.ps1"),
      `$env:ANDROID_HOME = ${quoted(sdk)}; $env:JAVA_HOME = ${quoted(root)}`,
    );
    for (const version of ["9.0.0", "36.0.0", "37.0.0-rc1"])
      mkdirSync(join(sdk, "build-tools", version), { recursive: true });
    const buildTools = join(sdk, "build-tools", "36.0.0");
    const seen = join(root, "seen.json");
    writeFileSync(
      join(scripts, "release-check.mjs"),
      `import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const [apk, folder, tools, signer] = process.argv.slice(2);
const read = (name) => readFileSync(folder + "/" + name, "utf8").trim();
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ apk, tools, signer,
  signerReport: read("signer.txt"), files: read("files.txt").split(/\\r?\\n/),
  dex: readdirSync(folder + "/dex") }));
process.exit(signer ? 1 : 0);`,
    );
    const apk = join(root, "my [new] 100% &more %PATH%.apk");
    const zip = `Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($env:APK, 'Create')
foreach ($name in 'classes.dex', 'classes2.dex', 'assets/classes3.dex') { $archive.CreateEntry($name).Open().Dispose() }
$archive.Dispose()`;
    writeFileSync(join(root, "zip.ps1"), zip.replace("$env:APK", quoted(apk)));
    assert.equal(runPowerShell(join(root, "zip.ps1")).status, 0);
    const check = (...more) =>
      runPowerShell(join(scripts, "check-apk.ps1"), "-ApkPath", apk, ...more);
    const left = () => readdirSync(join(root, ".artifacts"));

    // Stands in for Java, which runs the signature check of the newest finished build tools.
    const signer = (output, status) =>
      writeFileSync(
        join(root, "bin", "java.ps1"),
        `$jar = ${quoted(join(buildTools, "lib", "apksigner.jar"))}
if ($args[-1] -cne ${quoted(apk)} -or $args -notcontains $jar -or $args -notcontains 'verify') { exit 9 }
'${output}'
exit ${status}`,
      );
    mkdirSync(join(root, "bin"));
    signer("DOES NOT VERIFY", 1);
    const invalid = check();
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /signature is not valid[^]*DOES NOT VERIFY/);
    assert.deepEqual(left(), []);

    signer("Number of signers: 1", 0);
    const passed = check();
    assert.equal(passed.status, 0, passed.stderr);
    assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), {
      apk,
      tools: buildTools,
      signer: "",
      signerReport: "Number of signers: 1",
      files: ["classes.dex", "classes2.dex", "assets/classes3.dex"],
      dex: ["classes.dex", "classes2.dex"],
    });
    const other = check("-ExpectedSignerSha256", "b".repeat(64));
    assert.equal(other.status, 1);
    assert.equal(JSON.parse(readFileSync(seen, "utf8")).signer, "b".repeat(64));
    assert.deepEqual(left(), []);
  },
);
