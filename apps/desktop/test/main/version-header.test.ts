import { describe, expect, it, vi } from 'vitest';
import { withDesktopVersion } from '../../src/main/version-header';

const API = 'https://api.example.test';

function setup(status = 200) {
  const seen: { url: string; headers: Headers }[] = [];
  const fake = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push({ url: request.url, headers: request.headers });
    return new Response('{}', { status });
  }) as unknown as typeof fetch;
  const onUpdateRequired = vi.fn();
  const wrapped = withDesktopVersion(fake, { apiUrl: API, version: '0.1.0', onUpdateRequired });
  return { seen, wrapped, onUpdateRequired };
}

describe('withDesktopVersion', () => {
  it('adds_the_header_only_for_the_api', async () => {
    const { seen, wrapped } = setup();
    await wrapped(`${API}/api/v1/me`);
    await wrapped('https://abc.supabase.co/auth/v1/token');
    expect(seen[0]?.headers.get('x-desktop-version')).toBe('0.1.0');
    expect(seen[1]?.headers.get('x-desktop-version')).toBeNull();
  });

  it('keeps_the_callers_headers', async () => {
    const { seen, wrapped } = setup();
    await wrapped(new URL(`${API}/api/v1/me`), { headers: { authorization: 'Bearer t' } });
    expect(seen[0]?.headers.get('authorization')).toBe('Bearer t');
    expect(seen[0]?.headers.get('x-desktop-version')).toBe('0.1.0');
  });

  it('a_426_marks_update_required', async () => {
    const { wrapped, onUpdateRequired } = setup(426);
    const res = await wrapped(`${API}/api/v1/me`);
    expect(res.status).toBe(426);
    expect(onUpdateRequired).toHaveBeenCalledTimes(1);
    expect(await res.text()).toBe('{}');
  });

  it('a_426_from_another_host_is_ignored', async () => {
    const { wrapped, onUpdateRequired } = setup(426);
    await wrapped('https://abc.supabase.co/x');
    expect(onUpdateRequired).not.toHaveBeenCalled();
  });
});
