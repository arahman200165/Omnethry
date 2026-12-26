const preset = require('jest-expo/jest-preset');

const [dependencies, ...rest] = preset.transformIgnorePatterns;

module.exports = {
  ...preset,
  // The preset leaves dependencies untransformed; these also ship only ES modules.
  transformIgnorePatterns: [
    dependencies.replace('(?!(', '(?!(intl-messageformat|@formatjs|openapi-fetch|openapi-typescript-helpers|'),
    ...rest,
  ],
};
