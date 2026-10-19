import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'domain',
          include: ['packages/*/test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'db',
          include: ['tests/integration/db/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: 30000,
        },
      },
    ],
  },
});
