import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classReader,
  findProblems,
  readBadging,
  readFonts,
  readManifest,
  readPermissions,
  readSigners,
} from "./release-check.mjs";

const digest = "ab".repeat(32);
const expected = {
  package: "net.example.app",
  version: "1.2.3",
  versionCode: 45,
  signer: { sha256: digest.toUpperCase() },
  abi: "arm64-v8a",
  permissions: {
    "android.permission.INTERNET": "",
    "android.permission.READ_EXTERNAL_STORAGE (up to SDK 32)": "",
  },
  exported: {
    "net.example.app.MainActivity": "",
    "net.example.app.Tile (needs android.permission.BIND_TILE)": "",
  },
  intents: {
    "android.intent.action.MAIN": "",
    "android.intent.action.SEND mimeType=text/plain": "",
    "android.intent.action.VIEW scheme=example": "",
  },
  foregroundServices: { "net.example.app.Alerts (type 0x200)": "" },
  fonts: { "raw/fonts_ionicons": "" },
  files: { "assets/index.android.bundle": "" },
  constructors: { "androidx.work.impl.WorkDatabase_Impl": "()V" },
};

const permissionDump = `package: net.example.app
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='32'
permission: net.example.app.PRIVATE
`;
const badging = `package: name='net.example.app' versionCode='45' versionName='1.2.3' platformBuildVersionName='17'
minSdkVersion:'24'
targetSdkVersion:'36'
application-label:'Example'
native-code: 'arm64-v8a'
`;
const signerReport = `Verifies
Verified using v2 scheme (APK Signature Scheme v2): true
Number of signers: 1
V2 Signer: certificate DN: CN=Example
V2 Signer: certificate SHA-256 digest: ${digest}
V2 Signer: certificate SHA-1 digest: ${"cd".repeat(20)}
V2 Signer: public key SHA-256 digest: ${"ef".repeat(32)}
`;
const resources = `  type raw id=0f entryCount=2
    resource 0x7f0f000d raw/fonts_ionicons
      () (file) res/ER.ttf
    resource 0x7f0f000e raw/notice
      () (file) res/x.txt
`;
const android = (name, id, value) =>
  `A: http://schemas.android.com/apk/res/android:${name}(${id})=${value}`;
const named = (value) => android("name", "0x01010003", `"${value}" (Raw: "${value}")`);
const manifest = `N: android=http://schemas.android.com/apk/res/android (line=2)
  E: manifest (line=2)
    A: package="net.example.app" (Raw: "net.example.app")
      E: queries (line=5)
          E: intent (line=6)
              E: data (line=7)
                ${android("scheme", "0x01010027", '"https" (Raw: "https")')}
      E: application (line=10)
        ${named("net.example.app.MainApplication")}
        ${android("usesCleartextTraffic", "0x010104ec", "false")}
          E: activity (line=20)
            ${named("net.example.app.MainActivity")}
            ${android("exported", "0x01010010", "true")}
              E: intent-filter (line=21)
                  E: action (line=22)
                    ${named("android.intent.action.MAIN")}
              E: intent-filter (line=23)
                  E: action (line=24)
                    ${named("android.intent.action.VIEW")}
                  E: data (line=25)
                    ${android("scheme", "0x01010027", '"example" (Raw: "example")')}
              E: intent-filter (line=26)
                  E: action (line=27)
                    ${named("android.intent.action.SEND")}
                  E: data (line=28)
                    ${android("mimeType", "0x01010026", '"text/plain" (Raw: "text/plain")')}
          E: service (line=30)
            ${named("net.example.app.Alerts")}
            ${android("exported", "0x01010010", "false")}
            ${android("foregroundServiceType", "0x01010599", "0x00000200")}
          E: service (line=33)
            ${named("net.example.app.Tile")}
            ${android("permission", "0x01010006", '"android.permission.BIND_TILE" (Raw: "android.permission.BIND_TILE")')}
            ${android("exported", "0x01010010", "true")}
          E: receiver (line=36)
            ${named("net.example.app.Private")}
`;
const method = (name, type) => `    #0              : (in Landroidx/work/impl/WorkDatabase_Impl;)
      name          : '${name}'
      type          : '${type}'
      access        : 0x10001 (PUBLIC CONSTRUCTOR)`;
const classDump = (...methods) => `Class #1            -
  Class descriptor  : 'Landroidx/work/impl/WorkDatabase_Impl;'
  Direct methods    -
${methods.join("\n")}
Class #2            -
  Class descriptor  : 'La/b;'
  Direct methods    -
${method("<init>", "()V")}`;
const classesIn = (dump) => {
  const reader = classReader();
  for (const line of dump.split("\n")) reader.line(line);
  return reader.classes;
};

/** What the check says about a correct APK with one of its reports replaced. */
const problems = (changed = {}) =>
  findProblems(
    {
      ...readBadging(changed.badging ?? badging),
      ...readManifest(changed.manifest ?? manifest),
      permissions: readPermissions(changed.permissions ?? permissionDump),
      signers: readSigners(changed.signers ?? signerReport),
      fonts: readFonts(changed.resources ?? resources),
      files: new Set(changed.files ?? ["assets/index.android.bundle", "classes.dex"]),
      classes: classesIn(
        changed.classes ?? classDump(method("<init>", "()V"), method("a", "(I)V")),
      ),
    },
    expected,
  );

test("accepts an APK that matches", () => {
  assert.deepEqual(problems(), []);
});

test("reports an unlisted, a missing and a widened permission", () => {
  const permissions = permissionDump
    .replace(" maxSdkVersion='32'", "")
    .concat("uses-permission-sdk-23: name='android.permission.READ_SMS'\n");
  assert.deepEqual(problems({ permissions }), [
    "Not on the approved list: permission android.permission.READ_EXTERNAL_STORAGE",
    "Not on the approved list: permission android.permission.READ_SMS",
    "Approved but missing from the APK: permission android.permission.READ_EXTERNAL_STORAGE (up to SDK 32)",
  ]);
});

test("refuses a line that it cannot read", () => {
  assert.throws(
    () => readPermissions("uses-permission: something new"),
    /Unexpected permission line/,
  );
  assert.throws(() => readManifest(manifest + "  X: new\n"), /Unexpected manifest line/);
  assert.throws(() => readManifest(""), /Could not read the application/);
  assert.throws(() => readBadging("ERROR: not an APK"), /Could not read the package name/);
});

test("reports another app, version or processor type", () => {
  assert.deepEqual(
    problems({
      badging: badging
        .replace("net.example.app", "net.example.other")
        .replace("versionCode='45'", "versionCode='44'")
        .replace("native-code: 'arm64-v8a'", "native-code: 'arm64-v8a' 'x86_64'"),
    }),
    [
      "Wrong application ID: net.example.other, expected net.example.app",
      "Wrong version: 1.2.3 (44), expected 1.2.3 (45)",
      "Wrong ABI: arm64-v8a, x86_64, expected arm64-v8a",
    ],
  );
  assert.deepEqual(problems({ badging: badging.replace(/native-code.*\n/, "") }), [
    "Wrong ABI: none, expected arm64-v8a",
  ]);
});

test("reports another, a second and an absent signer", () => {
  const other = "12".repeat(32);
  const pairs = digest.toUpperCase().match(/../g).join(":");
  assert.deepEqual(problems({ signers: signerReport.replace(digest, pairs) }), []);
  assert.deepEqual(problems({ signers: signerReport.replace(digest, other) }), [
    `Wrong signing certificate: ${other}, expected ${digest}`,
  ]);
  const second = `V3.1 Signer (minSdkVersion=33): certificate SHA-256 digest: ${other}\n`;
  assert.deepEqual(
    problems({ signers: signerReport.replace("signers: 1", "signers: 2") + second }),
    [
      "Wrong number of signers: 2, expected 1",
      `Wrong signing certificate: ${digest}, ${other}, expected ${digest}`,
    ],
  );
  assert.deepEqual(problems({ signers: "Verifies\n" }), [
    "Wrong number of signers: none, expected 1",
    `Wrong signing certificate: none, expected ${digest}`,
  ]);
});

test("reports a component that other apps can newly reach", () => {
  assert.deepEqual(
    problems({
      manifest: manifest
        // The tile loses the permission that keeps other apps out.
        .replace(/ +A: \S+permission\(0x01010006\).*\n/, "")
        // Android exports a component with a filter unless it says otherwise.
        .concat("              E: intent-filter (line=37)\n"),
    }),
    [
      "Not on the approved list: exported component net.example.app.Tile",
      "Not on the approved list: exported component net.example.app.Private",
      "Approved but missing from the APK: exported component net.example.app.Tile (needs android.permission.BIND_TILE)",
    ],
  );
});

test("reads each kind of component, and only Android's own attributes", () => {
  const component = (tag, more) =>
    manifest +
    `          E: ${tag} (line=40)
            ${named("net.example.app.New")}
            ${more}
`;
  const found = ["Not on the approved list: exported component net.example.app.New"];
  const yes = android("exported", "0x01010010", "true");
  for (const tag of ["activity", "activity-alias", "service", "receiver", "provider"]) {
    assert.deepEqual(problems({ manifest: component(tag, yes) }), found, tag);
    // Android does not know these, whatever a build tool meant by them.
    for (const other of [
      "A: http://example.net/x:exported=false",
      'A: exported="false" (Raw: "false")',
      'A: http://example.net/x:permission="android.permission.DUMP" (Raw: "android.permission.DUMP")',
    ])
      assert.deepEqual(
        problems({ manifest: component(tag, `${yes}\n            ${other}`) }),
        found,
        other,
      );
  }
});

test("reports an action that an exported component newly accepts", () => {
  assert.deepEqual(
    problems({
      manifest: manifest.replace(
        /( +)E: service \(line=30\)/,
        (service, indent) => `${indent}    E: intent-filter (line=29)
${indent}        E: action (line=29)
${indent}          ${named("net.example.app.RESET")}
${service}`,
      ),
    }),
    ["Not on the approved list: intent net.example.app.RESET"],
  );
});

test("reports a changed link, share type and foreground service", () => {
  assert.deepEqual(
    problems({
      manifest: manifest
        .replaceAll("text/plain", "*/*")
        .replaceAll('"example"', '"content://a:b=c"')
        .replace("0x00000200", "0x00000002"),
    }),
    [
      "Not on the approved list: intent android.intent.action.VIEW scheme=content://a:b=c",
      "Not on the approved list: intent android.intent.action.SEND mimeType=*/*",
      "Approved but missing from the APK: intent android.intent.action.SEND mimeType=text/plain",
      "Approved but missing from the APK: intent android.intent.action.VIEW scheme=example",
      "Not on the approved list: foreground service net.example.app.Alerts (type 0x2)",
      "Approved but missing from the APK: foreground service net.example.app.Alerts (type 0x200)",
    ],
  );
});

test("reports a debug build and unencrypted traffic", () => {
  const flag = `        ${android("usesCleartextTraffic", "0x010104ec", "false")}\n`;
  const extra = (name, id, value) => flag + `        ${android(name, id, value)}\n`;
  const traffic = ["The manifest does not rule out unencrypted traffic"];
  for (const [replacement, found] of [
    ["", traffic],
    [flag.replace("false", "true"), traffic],
    [extra("networkSecurityConfig", "0x01010527", "@0x7f130009"), traffic],
    [extra("debuggable", "0x0101000f", "true"), ["The APK is debuggable"]],
    [extra("debuggable", "0x0101000f", "@0x7f050001"), ["The APK is debuggable"]],
    [extra("debuggable", "0x0101000f", "false"), []],
    [extra("testOnly", "0x01010272", "true"), ["The APK is for tests only"]],
    [extra("testOnly", "0x01010272", "0xffffffff"), ["The APK is for tests only"]],
  ])
    assert.deepEqual(problems({ manifest: manifest.replace(flag, replacement) }), found);
});

test("reports an extra font and a missing file", () => {
  assert.deepEqual(
    problems({
      resources: resources.replace("raw/notice", "raw/fonts_feather").replace("x.txt", "x.ttf"),
      files: ["classes.dex"],
    }),
    [
      "Not on the approved list: font raw/fonts_feather",
      "Missing file: assets/index.android.bundle",
    ],
  );
});

test("reports a constructor that code shrinking removed, changed or renamed", () => {
  for (const classes of [
    classDump(method("a", "()V")),
    classDump(method("<init>", "(I)V")),
    classDump(method("<init>", "()V")).replaceAll("WorkDatabase_Impl", "c"),
  ])
    assert.deepEqual(problems({ classes }), [
      "Removed by code shrinking: constructor ()V of androidx.work.impl.WorkDatabase_Impl",
    ]);
});

test("every approved entry states its reason", () => {
  const { constructors, ...lists } = JSON.parse(
    readFileSync(new URL("./release-expectations.json", import.meta.url), "utf8"),
  );
  assert.ok(Object.keys(constructors).length);
  for (const list of [
    "permissions",
    "exported",
    "intents",
    "foregroundServices",
    "fonts",
    "files",
  ]) {
    assert.ok(Object.keys(lists[list]).length, list);
    for (const [name, reason] of Object.entries(lists[list])) assert.ok(reason, name);
  }
});

test("runs when the checkout is reached through a link", () => {
  const folder = mkdtempSync(join(tmpdir(), "release-check-"));
  const link = join(folder, "android");
  symlinkSync(fileURLToPath(new URL(".", import.meta.url)), link, "junction");
  try {
    const result = spawnSync(process.execPath, [
      join(link, "release-check.mjs"),
      "no.apk",
      folder,
      folder,
    ]);
    assert.notEqual(result.status, 0);
  } finally {
    rmSync(link);
    rmSync(folder, { recursive: true });
  }
});
