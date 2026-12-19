export default [{
  ignores: ['dist/**', 'node_modules/**', 'test-results/**', '.npm-cache/**'],
  files: ['**/*.{js,mjs}'],
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  rules: {
    'for-direction': 'error', 'no-async-promise-executor': 'error',
    'no-constant-condition': ['error', { checkLoops: 'none' }],
    'no-dupe-args': 'error', 'no-dupe-keys': 'error', 'no-empty-pattern': 'error',
    'no-fallthrough': 'error', 'no-func-assign': 'error', 'no-invalid-regexp': 'error',
    'no-unreachable': 'error', 'no-unsafe-finally': 'error', 'no-unsafe-optional-chaining': 'error',
    'use-isnan': 'error', 'valid-typeof': 'error',
  },
}];
