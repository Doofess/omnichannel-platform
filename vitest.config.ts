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
          globalSetup: ['tests/integration/db/support/global-setup.ts'],
          testTimeout: 30000,
        },
      },
      {
        test: {
          name: 'api',
          include: ['apps/api/test/**/*.test.ts'],
          fileParallelism: false,
          globalSetup: ['tests/integration/db/support/global-setup.ts'],
          testTimeout: 30000,
        },
      },
    ],
  },
});
