const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
  AndroidConfig,
} = require("expo/config-plugins");

const DEFAULT_ANDROID_PACKAGE = "net.taild39a23.hermesmobile";
const SHORTCUTS_META_NAME = "android.app.shortcuts";
const SHORTCUTS_RESOURCE = "@xml/hermes_shortcuts";

/** The recent chats that the app offers in Android's share sheet: ChatShortcuts.kt names it too. */
const CHAT_CATEGORY = "net.taild39a23.hermesmobile.category.CHAT";

const SHORTCUT_STRINGS = [
  { name: "hermes_shortcut_inbox_short", value: "Attention Inbox" },
  { name: "hermes_shortcut_inbox_long", value: "Open Attention Inbox" },
  { name: "hermes_shortcut_ops_short", value: "Mission Control" },
  { name: "hermes_shortcut_ops_long", value: "Open Mission Control" },
];

function buildShortcutsXml(androidPackage = DEFAULT_ANDROID_PACKAGE) {
  const pkg = androidPackage || DEFAULT_ANDROID_PACKAGE;
  const targetClass = `${pkg}.MainActivity`;
  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <shortcut
    android:shortcutId="hermes_inbox"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/hermes_shortcut_inbox_short"
    android:shortcutLongLabel="@string/hermes_shortcut_inbox_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${pkg}"
      android:targetClass="${targetClass}"
      android:data="hermesmobile://inbox" />
  </shortcut>
  <shortcut
    android:shortcutId="hermes_ops"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/hermes_shortcut_ops_short"
    android:shortcutLongLabel="@string/hermes_shortcut_ops_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${pkg}"
      android:targetClass="${targetClass}"
      android:data="hermesmobile://ops" />
  </shortcut>
  <share-target android:targetClass="${targetClass}">
    <data android:mimeType="text/*" />
    <data android:mimeType="application/pdf" />
    <data android:mimeType="application/json" />
    <data android:mimeType="image/*" />
    <category android:name="${CHAT_CATEGORY}" />
  </share-target>
</shortcuts>
`;
}

function addShortcutsMetaData(activity) {
  const metaData = activity["meta-data"] || (activity["meta-data"] = []);
  const existing = metaData.find((entry) => entry.$?.["android:name"] === SHORTCUTS_META_NAME);
  if (existing) {
    existing.$["android:resource"] = SHORTCUTS_RESOURCE;
  } else {
    metaData.push({
      $: {
        "android:name": SHORTCUTS_META_NAME,
        "android:resource": SHORTCUTS_RESOURCE,
      },
    });
  }
  return activity;
}

function writeShortcutsXml(platformProjectRoot, androidPackage = DEFAULT_ANDROID_PACKAGE) {
  const xmlDir = path.join(platformProjectRoot, "app", "src", "main", "res", "xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  const target = path.join(xmlDir, "hermes_shortcuts.xml");
  fs.writeFileSync(target, buildShortcutsXml(androidPackage), "utf8");
  return target;
}

module.exports = function withMissionControlAndroid(config) {
  const androidPackage = config.android?.package || DEFAULT_ANDROID_PACKAGE;

  config = withStringsXml(config, (mod) => {
    mod.modResults = AndroidConfig.Strings.setStringItem(
      SHORTCUT_STRINGS.map((item) => ({
        $: { name: item.name, translatable: "false" },
        _: item.value,
      })),
      mod.modResults,
    );
    return mod;
  });

  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      writeShortcutsXml(mod.modRequest.platformProjectRoot, androidPackage);
      return mod;
    },
  ]);

  config = withAndroidManifest(config, (mod) => {
    addShortcutsMetaData(AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults));
    return mod;
  });

  return config;
};

module.exports.SHORTCUT_STRINGS = SHORTCUT_STRINGS;
module.exports.buildShortcutsXml = buildShortcutsXml;
module.exports.addShortcutsMetaData = addShortcutsMetaData;
module.exports.writeShortcutsXml = writeShortcutsXml;
