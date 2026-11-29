import { defineConfig } from 'vitest/config';

// Main-process tests (Task 5) run in node with `electron` mocked; renderer tests (Task 6+) opt into jsdom with
// `// @vitest-environment jsdom` or the renderer project below. e2e/ belongs to Playwright, not Vitest.
// `renderer-tz` runs the `*.tz.test.tsx` files with the PC in America/New_York, to prove that no instant is built
// from the device's time zone (Review Focus 1).
const SETUP = ['./test/setup/temporalNow.ts']; // Temporal.Now reads the faked Date (issue #70)

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'main', include: ['test/main/**/*.test.ts'], environment: 'node', setupFiles: SETUP } },
      {
        test: {
          name: 'renderer',
          include: ['test/renderer/**/*.test.{ts,tsx}'],
          exclude: ['test/renderer/**/*.tz.test.tsx'],
          environment: 'jsdom',
          setupFiles: SETUP,
          // Vitest skips style sheets, so `?raw` of one reads empty; backdrop.test.tsx reads backdrop.css as text,
          // and roleWord.test.tsx reads ui.css as text (only that `?raw` import: the stylesheet itself stays skipped); activity.test.tsx reads shell.css the same way.
          css: { include: [/backdrop\.css/, /ui\.css\?raw/, /shell\.css\?raw/, /(activity|appointments|branch|calendar|inbox|update)\.css\?raw/] },
        },
      },
      {
        test: {
          name: 'renderer-tz',
          include: ['test/renderer/**/*.tz.test.tsx'],
          environment: 'jsdom',
          setupFiles: SETUP,
          env: { TZ: 'America/New_York' },
        },
      },
    ],
    passWithNoTests: false,
  },
});
