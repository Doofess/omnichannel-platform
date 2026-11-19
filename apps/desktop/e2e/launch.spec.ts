import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { AUTH_KEYS, BRIDGE_KEYS } from '../src/shared/bridge';

// One launch of the built app (out/main/index.js, built by e2e/global-setup.ts) shared by the five checks.
test.describe.configure({ mode: 'serial' });

let app: ElectronApplication;
let page: Page;
let userData: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'omni-desktop-e2e-'));
  app = await electron.launch({ args: ['out/main/index.js', `--user-data-dir=${userData}`] });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

test('window opens on app://staff/', () => {
  expect(page.url().startsWith('app://staff/')).toBe(true);
});

test('renderer has no Node', async () => {
  const seen = await page.evaluate(() => ({
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
  }));
  expect(seen).toEqual({ require: 'undefined', process: 'undefined' });
});

test('bridge exposes only the declared keys', async () => {
  const keys = await page.evaluate(() => Object.keys((window as unknown as { desktop: object }).desktop).sort());
  expect(keys).toEqual([...BRIDGE_KEYS].sort());
});

test('the auth bridge exposes exactly AUTH_KEYS', async () => {
  const keys = await page.evaluate(() => Object.keys((window as unknown as { desktop: { auth: object } }).desktop.auth).sort());
  expect(keys).toEqual([...AUTH_KEYS].sort());
});

test('first sign-in asks for a phone number, not an email', async () => {
  await expect(page.locator('input[type=tel]')).toBeVisible();
  await expect(page.locator('input[type=email]')).toHaveCount(0);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});

test('a PC that never signed in shows the GymBro name and the two legal links', async () => {
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'gymbro');
  await expect(page.getByRole('img', { name: 'GymBro' })).toBeVisible();
  await expect(page.locator('.auth-legal a')).toHaveCount(2);
});

test('CSP is set', async () => {
  const outcome = await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'blocked'));
  expect(outcome).toBe('blocked');
  const csp = await page.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'));
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe-eval');
});

test('navigation is blocked', async () => {
  await page.evaluate(() => {
    location.href = 'https://example.com';
  });
  await page.waitForTimeout(750);
  expect(page.url().startsWith('app://staff/')).toBe(true);
});
