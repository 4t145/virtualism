import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@virtualism\/web\/client$/,
        replacement: path.resolve(import.meta.dirname, 'apps/web/src/client.ts'),
      },
      {
        find: /^@virtualism\/demo-dnd5e\/client$/,
        replacement: path.resolve(import.meta.dirname, 'demos/dnd5e/src/client.ts'),
      },
    ],
  },
  plugins: [
    {
      name: 'virtualism-ftl-raw-text',
      transform(code, id) {
        const cleanId = id.split('?')[0] ?? id;
        if (cleanId.endsWith('.ftl')) {
          return {
            code: `export default ${JSON.stringify(code)};`,
            map: null,
          };
        }
        return undefined;
      },
    },
  ],
  test: {
    include: [
      'packages/*/src/**/tests.ts',
      'apps/*/src/**/tests.{ts,tsx}',
      'demos/*/src/**/tests.{ts,tsx}',
      'tests/**/*.test.ts',
    ],
    environment: 'node',
    passWithNoTests: false,
  },
});
