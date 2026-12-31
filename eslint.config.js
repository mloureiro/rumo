import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import boundaries from './tools/repo/eslint/index.js';

const WEB_STORAGE_NAMES = ['localStorage', 'sessionStorage', 'indexedDB'];

const NO_MANTINE_ALERT = {
  name: '@mantine/core',
  importNames: ['Alert', 'Notification'],
  message:
    'Every message box and every toast is the shared Notice (apps/web/src/components/Notice.tsx).',
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-bridge/**',
      '**/node_modules/**',
      '**/src-tauri/target/**',
      '**/src-tauri/gen/**',
      '**/src-tauri/resources/**',
      'wiki/**',
      '.claude/worktrees/**',
      'apps/mobile/src-tauri/**/*.js',
      'apps/mobile/dist-web/**',
      'apps/cli/src/worker/engines/codex/protocol/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,mts,js,mjs}'],
    plugins: { boundaries },
    rules: { 'boundaries/parts': 'error' },
  },
  {
    files: ['apps/server-app/frontend/**/*.js'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setTimeout: 'readonly',
        navigator: 'readonly',
      },
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/storage/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...WEB_STORAGE_NAMES.map((name) => ({
          name,
          message: 'Browser storage is reached only through apps/web/src/storage.',
        })),
      ],
      'no-restricted-properties': [
        'error',
        ...['window', 'globalThis', 'self'].flatMap((object) =>
          WEB_STORAGE_NAMES.map((property) => ({
            object,
            property,
            message: 'Browser storage is reached only through apps/web/src/storage.',
          })),
        ),
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [NO_MANTINE_ALERT] }],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/components/use-failure.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[arguments.1.value='brief']:not([arguments.2.value='ok']):matches([callee.property.name='push'], [callee.name='push'])",
          message:
            "A brief toast is raised only through useFailure's report, so the line and the toast say the same sentence.",
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/routes/**', 'apps/web/src/app/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [NO_MANTINE_ALERT],
          patterns: [
            {
              group: ['**/routes/**'],
              message:
                'Only app and routes import a route. Move what this module needs out of routes.',
            },
          ],
        },
      ],
    },
  },
);
