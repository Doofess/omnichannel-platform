import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';

const BASE = {
  API_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  REQUEST_DIGEST_KEY: 'k'.repeat(32),
  PUSH_TOKEN_KEY: randomBytes(32).toString('base64'),
  STORAGE_MODE: 'memory',
  SUPABASE_SECRET_KEY: 'placeholder-not-a-secret',
};
const KEY = randomBytes(32).toString('base64');
const WA = { WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TEMPLATE_NAME: 'verify_code' };

describe('VERIFY_MODE', () => {
  it('whatsapp with a code key parses', () => {
    const env = parseEnv({ ...BASE, ...WA, VERIFY_MODE: 'whatsapp', VERIFY_CODE_KEY: KEY });
    expect(env.VERIFY_MODE).toBe('whatsapp');
    expect(env.VERIFY_CODE_KEY).toBe(KEY);
  });

  it.each(['whatsapp', 'dev'] as const)('%s without VERIFY_CODE_KEY is rejected', (mode) => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: mode })).toThrow(/VERIFY_CODE_KEY/);
  });

  it.each(['', 'not base64 !!', randomBytes(16).toString('base64')])(
    'a VERIFY_CODE_KEY of %j (empty, not base64 or under 32 bytes) is rejected',
    (key) => {
      expect(() => parseEnv({ ...BASE, ...WA, VERIFY_MODE: 'whatsapp', VERIFY_CODE_KEY: key })).toThrow(/VERIFY_CODE_KEY/);
    },
  );

  it('the retired value twilio is rejected, and stale TWILIO_* variables are ignored', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'twilio' })).toThrow();
    const env = parseEnv({ ...BASE, VERIFY_MODE: 'disabled', TWILIO_AUTH_TOKEN: 'old', TWILIO_ACCOUNT_SID: 'ACold' });
    expect(env.VERIFY_MODE).toBe('disabled');
    expect(env).not.toHaveProperty('TWILIO_AUTH_TOKEN');
  });

  it('dev with a code key and without VERCEL_ENV parses', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'dev', VERIFY_CODE_KEY: KEY }).VERIFY_MODE).toBe('dev');
  });

  it('dev with VERCEL_ENV set is rejected (any Vercel deployment)', () => {
    for (const vercel of ['production', 'preview', 'development']) {
      expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'dev', VERIFY_CODE_KEY: KEY, VERCEL_ENV: vercel })).toThrow(/VERIFY_MODE/);
    }
  });

  it('the retired value supabase is rejected', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'supabase' })).toThrow();
  });

  it('disabled and fake parse without a code key', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'disabled' }).VERIFY_MODE).toBe('disabled');
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).VERIFY_MODE).toBe('fake');
  });

  it('SUPABASE_PUBLISHABLE_KEY is no longer required', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'disabled' })).not.toThrow();
  });
});

describe('SUPABASE_SECRET_KEY (desktop quick sign-in, plan 23)', () => {
  const { SUPABASE_SECRET_KEY: _omit, ...WITHOUT } = BASE;

  it.each(['whatsapp', 'dev', 'fake'] as const)('is required when VERIFY_MODE=%s', (mode) => {
    const extra = mode === 'whatsapp' ? WA : {};
    const withCodeKey = { ...WITHOUT, ...extra, VERIFY_MODE: mode, VERIFY_CODE_KEY: KEY };
    expect(() => parseEnv(withCodeKey)).toThrow(/SUPABASE_SECRET_KEY/);
    expect(() => parseEnv({ ...withCodeKey, SUPABASE_SECRET_KEY: '' })).toThrow(/SUPABASE_SECRET_KEY/);
    expect(parseEnv({ ...withCodeKey, SUPABASE_SECRET_KEY: 'k' }).SUPABASE_SECRET_KEY).toBe('k');
  });

  it('is not required when VERIFY_MODE=disabled', () => {
    expect(parseEnv({ ...WITHOUT, VERIFY_MODE: 'disabled' }).SUPABASE_SECRET_KEY).toBeUndefined();
  });
});

describe('STORAGE_MODE', () => {
  const WITH_VERIFY = { ...BASE, VERIFY_MODE: 'disabled' };
  const { STORAGE_MODE: _omit, ...WITHOUT } = WITH_VERIFY;

  it('defaults to disabled when unset, with or without a key, also on a Vercel deployment', () => {
    expect(parseEnv(WITHOUT).STORAGE_MODE).toBe('disabled');
    expect(parseEnv({ ...WITHOUT, STORAGE_SECRET_KEY: 'k' }).STORAGE_MODE).toBe('disabled');
    expect(parseEnv({ ...WITHOUT, VERCEL_ENV: 'production' }).STORAGE_MODE).toBe('disabled');
    expect(parseEnv({ ...WITHOUT, STORAGE_MODE: 'disabled' }).STORAGE_MODE).toBe('disabled');
  });

  it('an unknown value is still rejected', () => {
    expect(() => parseEnv({ ...WITHOUT, STORAGE_MODE: 'local' })).toThrow(/STORAGE_MODE/);
  });

  it('supabase needs STORAGE_SECRET_KEY', () => {
    expect(() => parseEnv({ ...WITHOUT, STORAGE_MODE: 'supabase' })).toThrow(/STORAGE_SECRET_KEY/);
    expect(() => parseEnv({ ...WITHOUT, STORAGE_MODE: 'supabase', STORAGE_SECRET_KEY: '' })).toThrow(/STORAGE_SECRET_KEY/);
    expect(parseEnv({ ...WITHOUT, STORAGE_MODE: 'supabase', STORAGE_SECRET_KEY: 'k' }).STORAGE_MODE).toBe('supabase');
  });

  it('memory parses without a key and is refused on a Vercel deployment', () => {
    expect(parseEnv({ ...WITHOUT, STORAGE_MODE: 'memory' }).STORAGE_MODE).toBe('memory');
    for (const vercel of ['production', 'preview', 'development']) {
      expect(() => parseEnv({ ...WITHOUT, STORAGE_MODE: 'memory', VERCEL_ENV: vercel })).toThrow(/STORAGE_MODE/);
    }
  });
});

describe('PIN_PEPPER (Windows PIN)', () => {
  it('PIN_PEPPER is optional and, when set, at least 32 characters', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).PIN_PEPPER).toBeUndefined();
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', PIN_PEPPER: 'p'.repeat(32) }).PIN_PEPPER).toBe('p'.repeat(32));
    let issues: { path: PropertyKey[] }[] = [];
    try {
      parseEnv({ ...BASE, VERIFY_MODE: 'fake', PIN_PEPPER: 'p'.repeat(31) });
    } catch (err) {
      issues = (err as { issues: { path: PropertyKey[] }[] }).issues;
    }
    expect(issues.map((i) => i.path)).toEqual([['PIN_PEPPER']]);
  });
});

describe('IP_KEY (phone sign-in public limits)', () => {
  it('IP_KEY is optional and, when set, at least 32 characters', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).IP_KEY).toBeUndefined();
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', IP_KEY: 'i'.repeat(32) }).IP_KEY).toBe('i'.repeat(32));
    let issues: { path: PropertyKey[] }[] = [];
    try {
      parseEnv({ ...BASE, VERIFY_MODE: 'fake', IP_KEY: 'i'.repeat(31) });
    } catch (err) {
      issues = (err as { issues: { path: PropertyKey[] }[] }).issues;
    }
    expect(issues.map((i) => i.path)).toEqual([['IP_KEY']]);
  });

  it('is not required on Vercel', () => {
    expect(parseEnv({ ...BASE, STORAGE_MODE: 'disabled', VERIFY_MODE: 'fake', VERCEL_ENV: 'production' }).IP_KEY).toBeUndefined();
  });
});

describe('REVIEW_LOGINS (store-review logins)', () => {
  const issuePaths = (value: string): PropertyKey[][] => {
    try {
      parseEnv({ ...BASE, VERIFY_MODE: 'fake', REVIEW_LOGINS: value });
    } catch (err) {
      return (err as { issues: { path: PropertyKey[] }[] }).issues.map((i) => i.path);
    }
    return [];
  };
  const entry = (n: number) => ({ phone_e164: `+97250000000${n}0`, code: '246810' });

  it('is optional, and a valid JSON list parses to the array', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).REVIEW_LOGINS).toBeUndefined();
    const list = [entry(1), entry(2)];
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', REVIEW_LOGINS: JSON.stringify(list) }).REVIEW_LOGINS).toEqual(list);
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', REVIEW_LOGINS: JSON.stringify([]) }).REVIEW_LOGINS).toEqual([]);
  });

  it('an empty value counts as unset, so the API still starts', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', REVIEW_LOGINS: '' }).REVIEW_LOGINS).toBeUndefined();
  });

  it('REVIEW_LOGINS must be a JSON list of a phone and a six-digit code', () => {
    expect(issuePaths('not json')).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify({ phone_e164: '+972500000010', code: '246810' }))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([{ phone_e164: 'abc', code: '246810' }]))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([{ phone_e164: '+972500000010', code: '24681' }]))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([{ phone_e164: '+972500000010', code: '2468101' }]))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([{ phone_e164: '+972500000010', code: 'abcdef' }]))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([{ phone_e164: '+972500000010', code: '246810', extra: 1 }]))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([1, 2, 3, 4, 5, 6].map(entry)))).toEqual([['REVIEW_LOGINS']]);
    expect(issuePaths(JSON.stringify([1, 2, 3, 4, 5].map(entry)))).toEqual([]);
  });

  it('the error text never contains the code', () => {
    const bad = { ...BASE, VERIFY_MODE: 'fake', REVIEW_LOGINS: JSON.stringify([{ phone_e164: 'abc', code: '246810' }]) };
    expect(() => parseEnv(bad)).toThrow();
    let text = '';
    try {
      parseEnv(bad);
    } catch (err) {
      text = `${String(err)} ${JSON.stringify((err as { issues: unknown }).issues)}`;
    }
    expect(text).not.toBe('');
    expect(text).not.toContain('246810');
  });
});

describe('DESKTOP_MIN_VERSION', () => {
  it('is optional and must be major.minor.patch', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).DESKTOP_MIN_VERSION).toBeUndefined();
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', DESKTOP_MIN_VERSION: '0.2.0' }).DESKTOP_MIN_VERSION).toBe('0.2.0');
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'fake', DESKTOP_MIN_VERSION: '0.2' })).toThrow(/DESKTOP_MIN_VERSION/);
  });

  it('an_empty_value_counts_as_unset_so_the_api_still_starts', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', DESKTOP_MIN_VERSION: '' }).DESKTOP_MIN_VERSION).toBeUndefined();
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake', DESKTOP_MIN_VERSION: '  ' }).DESKTOP_MIN_VERSION).toBeUndefined();
  });
});
