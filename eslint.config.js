// Flat config. Type-aware linting is on for every TypeScript file in the repo:
// `projectService` hands typescript-eslint the same program `tsc --noEmit`
// builds, so rules like no-floating-promises and no-misused-promises can see
// real types rather than guessing from syntax.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '*.min.js'],
  },

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
        ...globals.webextensions,
      },
    },
    linterOptions: {
      // A disable comment that no longer suppresses anything is dead weight and
      // hides the moment a rule starts applying again.
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // ── Where the type-aware rules earn their keep ────────────────────────
      // A dropped promise in a service worker is a comparison that silently
      // never finishes, so these three are hard errors.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',

      // ── Deliberate relaxations, each with a reason ────────────────────────
      // The extension's inputs are JSON-LD, page DOM, and `chrome.*` message
      // payloads. Those cross into the program as `any` no matter how the code
      // is written; the guards that narrow them are hand-written and reviewed,
      // and turning these on produces hundreds of findings at exactly the
      // boundaries where a type assertion is the only available answer.
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',

      // `||` is load-bearing throughout the page readers: a title, brand, or
      // price that extracted as an EMPTY STRING must fall through to the next
      // candidate, which is exactly what `??` would stop doing. Rewriting these
      // would be a silent behaviour change, not a cleanup.
      '@typescript-eslint/prefer-nullish-coalescing': 'off',
      // `text.match(re)` reads better than `re.exec(text)` in extraction code
      // and behaves identically for the non-global patterns this rule targets.
      '@typescript-eslint/prefer-regexp-exec': 'off',

      // Log lines and panel copy interpolate numbers and nullable strings by
      // design; requiring a `String(...)` around each one is noise.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true, allowNullish: true, allowAny: true },
      ],

      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
          ignoreRestSiblings: true,
        },
      ],
      // `catch {}` around a malformed price or a blocked fetch is the intended
      // behaviour throughout the scrapers, but it has to say so.
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-console': 'off',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },

  // React views.
  {
    files: ['src/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Service worker: no DOM globals, but the worker ones.
  {
    files: ['src/background/**/*.ts'],
    languageOptions: {
      globals: { ...globals.serviceworker, ...globals.webextensions },
    },
  },

  // Build-time config runs in Node.
  {
    files: ['*.config.ts', '*.config.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // Tests.
  {
    files: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },

  // Plain-JS config files are not part of the TypeScript program, so the
  // type-aware rules have nothing to work from. Must come after the block that
  // turns projectService on.
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { parserOptions: { projectService: false, project: false } },
  },

  // Must stay last: switches off every rule Prettier already decides.
  prettier,
);
