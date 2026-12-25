const { withAndroidManifest } = require("expo/config-plugins");

const NAME = "android.permission.WRITE_EXTERNAL_STORAGE";

/**
 * Expo asks for this permission before it opens the camera on Android 9 and older. Newer versions
 * have no use for it, but the Expo modules declare it up to Android 12.
 */
function limitStoragePermission(manifest) {
  manifest.$ = { ...manifest.$, "xmlns:tools": "http://schemas.android.com/tools" };
  const permissions = (manifest["uses-permission"] ??= []);
  let entry = permissions.find((permission) => permission.$["android:name"] === NAME);
  if (!entry) permissions.push((entry = { $: { "android:name": NAME } }));
  entry.$["android:maxSdkVersion"] = "28";
  entry.$["tools:replace"] = "android:maxSdkVersion";
  return manifest;
}

module.exports = function withStoragePermission(config) {
  return withAndroidManifest(config, (config) => {
    limitStoragePermission(config.modResults.manifest);
    return config;
  });
};
module.exports.limitStoragePermission = limitStoragePermission;
