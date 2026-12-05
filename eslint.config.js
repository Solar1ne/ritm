import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['frontend/static/map-assets/leaflet-1.9.4/leaflet.esm.js'] },
  js.configs.recommended,
  {
    files: ['frontend/static/**/*.{js,mjs}'],
    ignores: ['frontend/static/service-worker.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['frontend/static/service-worker.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['frontend/tests/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}', 'eslint.config.js'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['scripts/*-check.mjs'],
    // Playwright evaluates callbacks inside the browser page.
    languageOptions: { globals: globals.browser },
  },
];
