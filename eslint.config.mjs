import globals from 'globals';
export default [
  { ignores: ['node_modules/**', 'dist/**'] },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.node,
        ...globals.browser,
        AudioWorkletProcessor: 'readonly',
        registerProcessor: 'readonly',
        sampleRate: 'readonly',
        currentFrame: 'readonly',
      },
    },
    rules: {
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-constant-binary-expression': 'error',
      'no-async-promise-executor': 'error',
    },
  },
  {
    files: ['main.js', 'preload.js', 'export*.js', 'main/**/*.js', '**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
];
