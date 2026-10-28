import { defineConfig } from 'vitest/config';

// Main-process tests (Task 5) run in node with `electron` mocked; renderer tests (Task 6+) opt into jsdom with
// `// @vitest-environment jsdom` or the renderer project below. e2e/ belongs to Playwright, not Vitest.
// `renderer-tz` runs the `*.tz.test.tsx` files with the PC in America/New_York, to prove that no instant is built
// from the device's time zone (Review Focus 1).
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'main', include: ['test/main/**/*.test.ts'], environment: 'node' } },
      {
        test: {
          name: 'renderer',
          include: ['test/renderer/**/*.test.{ts,tsx}'],
          exclude: ['test/renderer/**/*.tz.test.tsx'],
          environment: 'jsdom',
        },
      },
      {
        test: {
          name: 'renderer-tz',
          include: ['test/renderer/**/*.tz.test.tsx'],
          environment: 'jsdom',
          env: { TZ: 'America/New_York' },
        },
      },
    ],
    passWithNoTests: false,
  },
});
