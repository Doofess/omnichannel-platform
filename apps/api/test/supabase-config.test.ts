import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// D197: only the API sends SMS. Supabase Auth must have no SMS provider, no Send SMS hook, no test OTP and no phone
// MFA, or a signed-in user could make it send a code (PUT /auth/v1/user {phone}). auth-closed.test.ts checks
// the running Auth server locally; this file checks the config itself and also runs in CI.
const CONFIG = readFileSync(new URL('../../../supabase/config.toml', import.meta.url), 'utf8');

/** `[section]` -> `key = value` pairs of the active (uncommented) lines. Enough TOML for flat Auth settings. */
function sections(text: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let current = new Map<string, string>();
  out.set('', current);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header?.[1] !== undefined) {
      current = new Map();
      out.set(header[1].trim(), current);
      continue;
    }
    const pair = /^("[^"]*"|[^=\s]+)\s*=\s*(.*?)\s*(#.*)?$/.exec(line);
    if (pair?.[1] !== undefined && pair[2] !== undefined) current.set(pair[1].replace(/"/g, ''), pair[2]);
  }
  return out;
}

const parsed = sections(CONFIG);

describe('supabase/config.toml: Supabase Auth sends no SMS (D197)', () => {
  it('no SMS provider is enabled', () => {
    const enabled = [...parsed].filter(([name, keys]) => name.startsWith('auth.sms.') && keys.get('enabled') === 'true');
    expect(enabled.map(([name]) => name)).toEqual([]);
  });

  it('no Send SMS hook is enabled', () => {
    expect(parsed.get('auth.hook.send_sms')?.get('enabled') ?? 'false').toBe('false');
  });

  it('there is no test OTP table', () => {
    expect(parsed.has('auth.sms.test_otp')).toBe(false);
  });

  it('phone MFA enroll and verify are off', () => {
    const phone = parsed.get('auth.mfa.phone');
    expect(phone?.get('enroll_enabled')).toBe('false');
    expect(phone?.get('verify_enabled')).toBe('false');
  });

  it('no commented-out SMS provider or Send SMS hook is left ready to switch on', () => {
    const ready = CONFIG.split(/\r?\n/).filter((l) =>
      /^\s*#\s*\[auth\.(sms\.(?!twilio\])[a-z_]+|hook\.send_sms)\]/.test(l),
    );
    expect(ready).toEqual([]);
  });
});

// Plan R (S1 configuration 1): only the API's admin minter yields a session. Sign-up, the email provider, external
// providers, anonymous sign-in, manual linking and app-scheme redirects stay off; auth-closed.test.ts checks the
// running Auth server.
describe('supabase/config.toml: Supabase Auth is closed to everything but the admin minter (plan R)', () => {
  it('sign-up is closed in Auth and in the email provider', () => {
    expect(parsed.get('auth')?.get('enable_signup')).toBe('false');
    expect(parsed.get('auth.email')?.get('enable_signup')).toBe('false');
  });

  it('no external provider is enabled', () => {
    const enabled = [...parsed].filter(([name, keys]) => name.startsWith('auth.external.') && keys.get('enabled') === 'true');
    expect(enabled.map(([name]) => name)).toEqual([]);
  });

  it('no app-scheme redirect is allowed', () => {
    const urls = parsed.get('auth')?.get('additional_redirect_urls') ?? '[]';
    const list = JSON.parse(urls) as string[];
    expect(list.filter((u) => u.startsWith('omnipilot://'))).toEqual([]);
  });

  it('linking, anonymous sign-in and email changes stay locked', () => {
    expect(parsed.get('auth')?.get('enable_manual_linking')).toBe('false');
    expect(parsed.get('auth')?.get('enable_anonymous_sign_ins')).toBe('false');
    expect(parsed.get('auth.email')?.get('double_confirm_changes')).toBe('true');
  });

  it("token verifications allow the API's sign-ins", () => {
    expect(Number(parsed.get('auth.rate_limit')?.get('token_verifications'))).toBeGreaterThanOrEqual(300);
  });
});
