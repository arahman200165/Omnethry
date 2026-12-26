const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Windows limits paths to about 260 characters, which the native build of an app
 * in a monorepo exceeds. Setting OMNETHRY_CXX_DIR to a very short folder moves
 * the C++ intermediates there. Unset, as on Linux and CI, nothing changes.
 */
module.exports = (config) =>
  withAppBuildGradle(config, (gradle) => {
    gradle.modResults.contents += `
def shortNativeBuildDir = System.getenv("OMNETHRY_CXX_DIR")
if (shortNativeBuildDir) {
    android { externalNativeBuild { cmake { buildStagingDirectory shortNativeBuildDir } } }
}
`;
    return gradle;
  });
