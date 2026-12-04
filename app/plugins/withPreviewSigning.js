const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = function withPreviewSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    const marker = "// Hermes Mobile: protected preview signing";
    if (!mod.modResults.contents.includes(marker)) {
      mod.modResults.contents += `
${marker}
def hermesPreviewKeystore = System.getenv("HERMES_PREVIEW_KEYSTORE")
if (hermesPreviewKeystore) {
    android.signingConfigs.create("hermesPreview") {
        storeFile file(hermesPreviewKeystore)
        storePassword System.getenv("HERMES_PREVIEW_STORE_PASSWORD") ?: "android"
        keyAlias System.getenv("HERMES_PREVIEW_KEY_ALIAS") ?: "androiddebugkey"
        keyPassword System.getenv("HERMES_PREVIEW_KEY_PASSWORD") ?: "android"
    }
    android.buildTypes.release.signingConfig = android.signingConfigs.hermesPreview
}
`;
    }
    return mod;
  });
};
