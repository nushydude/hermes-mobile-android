const assert = require("node:assert/strict");
const test = require("node:test");
const { limitStoragePermission } = require("./withStoragePermission");

const name = "android.permission.WRITE_EXTERNAL_STORAGE";
const limited = {
  $: {
    "android:name": name,
    "android:maxSdkVersion": "28",
    "tools:replace": "android:maxSdkVersion",
  },
};

test("limits the storage permission once, whether or not the manifest has it", () => {
  const internet = { $: { "android:name": "android.permission.INTERNET" } };
  const widened = { $: { "android:name": name, "android:maxSdkVersion": "32" } };
  const manifest = limitStoragePermission({ $: {}, "uses-permission": [internet, widened] });
  assert.deepEqual(manifest["uses-permission"], [internet, limited]);
  assert.deepEqual(limitStoragePermission(manifest)["uses-permission"], [internet, limited]);
  assert.deepEqual(limitStoragePermission({})["uses-permission"], [limited]);
});
