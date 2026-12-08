import { defineConfig } from 'vitest/config';

export default defineConfig({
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
    include: ['packages/*/src/**/tests.ts', 'apps/*/src/**/tests.{ts,tsx}', 'tests/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
  },
});
