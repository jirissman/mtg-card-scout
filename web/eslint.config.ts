import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['.svelte-kit/', '.vercel/', 'build/']),
  js.configs.recommended,
  ts.configs.strictTypeChecked,
  svelte.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.svelte']
      }
    }
  },
  {
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // SvelteKit's generated `./$types` modules are the one extensionless exception.
              regex: String.raw`^(\.{1,2}/|#lib/|\$lib/)(?!.*\$types$)(?!.*\.\w+$)`,
              message: 'Write the file extension in local imports, e.g. ./http.ts.'
            }
          ]
        }
      ]
    }
  },
  {
    // Production code only; tests and dev scripts may parse JSON directly, e.g. for negative cases.
    files: ['src/**/*.ts', 'src/**/*.svelte'],
    ignores: ['src/lib/server/json.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'JSON', property: 'parse', message: 'Parse untrusted JSON with parseJson and a Zod schema (#lib/server/json.ts).' }
      ]
    }
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: { parser: ts.parser }
    }
  }
);
