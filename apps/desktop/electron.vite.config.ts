import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// `electron-vite build --mode test` (used by the Playwright smoke test) bakes in these synthetic values so config.ts
// does not throw. Real builds read MAIN_VITE_* from the environment or .env files (see .env.example).
const TEST_MAIN_ENV: Record<string, string> = {
  MAIN_VITE_API_URL: 'http://127.0.0.1:8787',
  MAIN_VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
  MAIN_VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
  MAIN_VITE_PILOT_BRANCH_ID: '00000000-0000-4000-8000-000000000001',
  MAIN_VITE_APP_ID: 'il.gymbro.staff.test',
};

// The workspace packages ship TypeScript sources, so main and preload bundle them instead of requiring them at run time.
// Supabase's client is bundled too, so the unpackaged app needs no node_modules beside out/ (plan 3 decides packaging).
const BUNDLED_WORKSPACE_PACKAGES = ['@omni/client-core', '@omni/api-client', '@omni/api-contract', '@omni/booking-domain', '@omni/strings', '@supabase/supabase-js'];

export default defineConfig(({ mode }) => ({
  main: {
    define:
      mode === 'test'
        ? Object.fromEntries(Object.entries(TEST_MAIN_ENV).map(([k, v]) => [`import.meta.env.${k}`, JSON.stringify(v)]))
        : {},
    build: { externalizeDeps: { exclude: BUNDLED_WORKSPACE_PACKAGES } },
  },
  preload: {
    build: { externalizeDeps: { exclude: BUNDLED_WORKSPACE_PACKAGES } },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') },
    },
  },
}));
