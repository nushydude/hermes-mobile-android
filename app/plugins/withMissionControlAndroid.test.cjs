const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  SHORTCUT_STRINGS,
  buildShortcutsXml,
  addShortcutsMetaData,
  writeShortcutsXml,
} = require("./withMissionControlAndroid");
const { addIncomingShareFilters } = require("./withIncomingShares");

test("attaches android.app.shortcuts meta-data to MainActivity idempotently", () => {
  const existingMeta = {
    $: { "android:name": "com.example.existing", "android:value": "true" },
  };
  const activity = {
    $: { "android:name": ".MainActivity", "android:exported": "true" },
    "meta-data": [existingMeta],
  };

  addShortcutsMetaData(activity);
  assert.equal(activity["meta-data"].length, 2);
  assert.strictEqual(activity["meta-data"][0], existingMeta);
  assert.deepEqual(activity["meta-data"][1], {
    $: {
      "android:name": "android.app.shortcuts",
      "android:resource": "@xml/hermes_shortcuts",
    },
  });

  // Second call must be idempotent without duplicating the entry.
  addShortcutsMetaData(activity);
  assert.equal(activity["meta-data"].length, 2);
});

test("updates an existing android.app.shortcuts entry in place", () => {
  const activity = {
    "meta-data": [
      {
        $: {
          "android:name": "android.app.shortcuts",
          "android:resource": "@xml/old_shortcuts",
        },
      },
    ],
  };

  addShortcutsMetaData(activity);
  assert.equal(activity["meta-data"].length, 1);
  assert.equal(activity["meta-data"][0].$["android:resource"], "@xml/hermes_shortcuts");
});

test("builds static shortcuts XML for inbox and ops deep links", () => {
  const xml = buildShortcutsXml("net.taild39a23.hermesmobile");
  assert.match(xml, /android:shortcutId="hermes_inbox"/);
  assert.match(xml, /android:data="hermesmobile:\/\/inbox"/);
  assert.match(xml, /android:shortcutId="hermes_ops"/);
  assert.match(xml, /android:data="hermesmobile:\/\/ops"/);
  assert.match(xml, /android:targetPackage="net\.taild39a23\.hermesmobile"/);
  assert.match(xml, /android:targetClass="net\.taild39a23\.hermesmobile\.MainActivity"/);
  for (const item of SHORTCUT_STRINGS) {
    assert.match(xml, new RegExp(`@string/${item.name}`));
  }
});

test("offers recent chats in the share sheet for what the app accepts", () => {
  const xml = buildShortcutsXml("net.taild39a23.hermesmobile");
  const target = /<share-target ([^>]*)>([\s\S]*?)<\/share-target>/.exec(xml);
  assert.equal(target[1], 'android:targetClass="net.taild39a23.hermesmobile.MainActivity"');
  const types = [...target[2].matchAll(/mimeType="([^"]+)"/g)].map((match) => match[1]);
  const { "intent-filter": filters } = addIncomingShareFilters({});
  const accepted = filters.map((filter) => filter.data[0].$["android:mimeType"]);
  assert.deepEqual(types, [...new Set(accepted)]);
  // Android only offers chats that carry the category of this target.
  const category = /<category android:name="([^"]+)"/.exec(target[2])[1];
  const kotlin = fs.readFileSync(
    path.join(
      __dirname,
      "../modules/hermes-sharing/android/src/main/java/net/taild39a23/hermesmobile/sharing/ChatShortcuts.kt",
    ),
    "utf8",
  );
  assert.ok(kotlin.includes(`CHAT_CATEGORY = "${category}"`));
});

test("writes res/xml/hermes_shortcuts.xml idempotently", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-shortcuts-"));
  try {
    const firstPath = writeShortcutsXml(tmpRoot, "net.taild39a23.hermesmobile");
    assert.equal(
      firstPath,
      path.join(tmpRoot, "app", "src", "main", "res", "xml", "hermes_shortcuts.xml"),
    );
    const firstContent = fs.readFileSync(firstPath, "utf8");
    const secondPath = writeShortcutsXml(tmpRoot, "net.taild39a23.hermesmobile");
    assert.equal(secondPath, firstPath);
    assert.equal(fs.readFileSync(secondPath, "utf8"), firstContent);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
