import { defineConfig } from 'vitest/config';

// Main-process tests (Task 5) run in node with `electron` mocked; renderer tests (Task 6+) opt into jsdom with
// `// @vitest-environment jsdom` or the renderer project below. e2e/ belongs to Playwright, not Vitest.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'main', include: ['test/main/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'renderer', include: ['test/renderer/**/*.test.{ts,tsx}'], environment: 'jsdom' } },
    ],
    passWithNoTests: false,
  },
});
