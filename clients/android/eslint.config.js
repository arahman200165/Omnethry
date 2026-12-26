const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  { ignores: ['android/**', '.expo/**'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          // Keeps layouts ready for right-to-left languages.
          selector:
            'Property[key.name=/^(margin|padding|border)(Left|Right)|^(left|right)$|^border(Top|Bottom)(Left|Right)Radius$/]',
          message: 'Use start and end so the layout mirrors in right-to-left languages.',
        },
      ],
    },
  },
]);
