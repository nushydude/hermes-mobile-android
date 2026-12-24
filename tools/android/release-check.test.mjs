import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classReader, findProblems, readPermissions } from "./release-check.mjs";

const expected = {
  permissions: {
    "android.permission.INTERNET": "",
    "android.permission.READ_EXTERNAL_STORAGE (up to SDK 32)": "",
  },
  constructors: { "androidx.work.impl.WorkDatabase_Impl": "()V" },
};
const permissionDump = `package: net.example.app
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='32'
permission: net.example.app.PRIVATE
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
const kept = classesIn(classDump(method("<init>", "()V"), method("a", "(I)V")));

test("accepts the approved permissions and the required constructors", () => {
  assert.deepEqual(findProblems(readPermissions(permissionDump), kept, expected), []);
});

test("reports an unlisted, a missing and a widened permission", () => {
  const dump = permissionDump
    .replace(" maxSdkVersion='32'", "")
    .concat("uses-permission-sdk-23: name='android.permission.READ_SMS'\n");
  assert.deepEqual(findProblems(readPermissions(dump), kept, expected), [
    "Permission not on the approved list: android.permission.READ_EXTERNAL_STORAGE",
    "Permission not on the approved list: android.permission.READ_SMS",
    "Approved permission missing from the APK: android.permission.READ_EXTERNAL_STORAGE (up to SDK 32)",
  ]);
});

test("refuses a permission line that it cannot read", () => {
  assert.throws(
    () => readPermissions("uses-permission: something new"),
    /Unexpected permission line/,
  );
});

test("reports a constructor that code shrinking removed, changed or renamed", () => {
  const problem = [
    "Removed by code shrinking: constructor ()V of androidx.work.impl.WorkDatabase_Impl",
  ];
  const permissions = readPermissions(permissionDump);
  for (const dump of [
    classDump(method("a", "()V")),
    classDump(method("<init>", "(I)V")),
    classDump(method("<init>", "()V")).replaceAll("WorkDatabase_Impl", "c"),
  ])
    assert.deepEqual(findProblems(permissions, classesIn(dump), expected), problem);
});

test("every approved permission states its reason", () => {
  const { permissions } = JSON.parse(
    readFileSync(new URL("./release-expectations.json", import.meta.url), "utf8"),
  );
  for (const [name, reason] of Object.entries(permissions)) assert.ok(reason, name);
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
