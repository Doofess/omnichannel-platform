import { afterAll, describe, expect, it } from 'vitest';
import { testApp, testEnv } from './support/harness.js';

const apps: ReturnType<typeof testApp>[] = [];
function appWith(min: string | undefined) {
  const t = testApp({ env: min === undefined ? testEnv : { ...testEnv, DESKTOP_MIN_VERSION: min } });
  apps.push(t);
  return t.app;
}
afterAll(async () => {
  await Promise.all(apps.map((t) => t.db.$client.end({ timeout: 1 })));
});

const PUBLIC = '/api/v1/auth/configuration';
const get = (app: ReturnType<typeof appWith>, path: string, version?: string) =>
  app.request(path, version === undefined ? {} : { headers: { 'x-desktop-version': version } });

describe('minimum desktop version', () => {
  it('no_minimum_never_blocks', async () => {
    const res = await get(appWith(undefined), PUBLIC, '0.0.1');
    expect(res.status).toBe(200);
  });

  it('requests_without_the_header_are_never_blocked', async () => {
    const res = await get(appWith('0.2.0'), PUBLIC);
    expect(res.status).toBe(200);
  });

  it('an_older_desktop_gets_426_client_update_required', async () => {
    const res = await get(appWith('0.2.0'), PUBLIC, '0.1.9');
    expect(res.status).toBe(426);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as { code: string; status: number; request_id: string };
    expect(body.code).toBe('CLIENT_UPDATE_REQUIRED');
    expect(body.status).toBe(426);
    expect(body.request_id).toBe(res.headers.get('x-request-id'));
  });

  it('equal_or_newer_passes', async () => {
    const app = appWith('0.2.0');
    expect((await get(app, PUBLIC, '0.2.0')).status).toBe(200);
    expect((await get(app, PUBLIC, '0.10.0')).status).toBe(200);
  });

  it('a_malformed_header_is_blocked_when_a_minimum_is_set', async () => {
    const res = await get(appWith('0.2.0'), PUBLIC, 'abc');
    expect(res.status).toBe(426);
    expect(((await res.json()) as { code: string }).code).toBe('CLIENT_UPDATE_REQUIRED');
  });

  it('blocks_before_authentication', async () => {
    const app = appWith('0.2.0');
    expect((await get(app, '/api/v1/me')).status).toBe(401);
    const res = await get(app, '/api/v1/me', '0.1.0');
    expect(res.status).toBe(426);
  });
});
