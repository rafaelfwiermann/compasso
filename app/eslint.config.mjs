import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', 'out/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // CLAUDE.md, "Onde cada coisa mora"
    files: ['src/**/*.ts'],
    ignores: ['src/test/**'],
    rules: { 'max-lines': ['error', 600] },
  },
  {
    // já passava do limite: teto próprio, que só baixa
    files: ['src/renderer/pecas.ts'],
    rules: { 'max-lines': ['error', 650] },
  },
  {
    files: ['src/renderer/**/*.ts'],
    languageOptions: { globals: { window: 'readonly', document: 'readonly', ResizeObserver: 'readonly' } },
  },
);
