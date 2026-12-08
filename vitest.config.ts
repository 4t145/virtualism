import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/tests.ts', 'apps/*/src/**/tests.{ts,tsx}', 'tests/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
  },
});
