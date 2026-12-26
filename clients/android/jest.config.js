const preset = require('jest-expo/jest-preset');

const [dependencies, ...rest] = preset.transformIgnorePatterns;

module.exports = {
  ...preset,
  setupFilesAfterEnv: [...(preset.setupFilesAfterEnv ?? []), '<rootDir>/test-support/setup.ts'],
  // The first render compiles the whole app, which is slow with a cold cache as on CI.
  testTimeout: 30_000,
  // The preset leaves dependencies untransformed; these also ship only ES modules.
  transformIgnorePatterns: [
    dependencies.replace('(?!(', '(?!(intl-messageformat|@formatjs|openapi-fetch|openapi-typescript-helpers|'),
    ...rest,
  ],
};
