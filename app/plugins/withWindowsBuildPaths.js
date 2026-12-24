const { withAppBuildGradle } = require("expo/config-plugins");
const setGradleBlock = require("./gradleBlock");

module.exports = function withWindowsBuildPaths(config) {
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = setGradleBlock(
      mod.modResults.contents,
      "hash C++ object paths for Windows Ninja",
      `
android {
    defaultConfig {
        externalNativeBuild {
            cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=240" }
        }
    }
}
`,
    );
    return mod;
  });
};
