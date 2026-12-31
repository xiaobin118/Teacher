import js from '@eslint/js'
import globals from 'globals'

export default [
  {
    files: ['**/*.{js,mjs}'],
    rules: {
      ...js.configs.recommended.rules,
      // Input validators intentionally match control characters to reject them.
      'no-control-regex': 'off',
      'no-unused-vars': ['error', {
        argsIgnorePattern: '^_', varsIgnorePattern: '^_$', caughtErrors: 'none', ignoreRestSiblings: true,
      }],
    },
  },
  { files: ['**/*.{js,mjs}'], ignores: ['web/**'], languageOptions: { globals: globals.nodeBuiltin } },
  // Playwright callbacks execute in the page.
  { files: ['web/**/*.js', 'scripts/*-ui.mjs'], languageOptions: { globals: globals.browser } },
]
