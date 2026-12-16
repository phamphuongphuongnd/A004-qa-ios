// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // A promise nobody awaits hides network errors (a TV that never answers): await it, or mark it `void` on purpose.
    files: ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: __dirname } },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    ignores: ['dist/*', 'android/*', 'ios/*', '.expo/*', 'design/*', 'drizzle/*', 'lab/*', 'qa/*', 'tools/*'],
  },
]);
