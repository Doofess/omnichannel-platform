import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';

const BASE = {
  API_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  REQUEST_DIGEST_KEY: 'k'.repeat(32),
  PUSH_TOKEN_KEY: randomBytes(32).toString('base64'),
};
const TWILIO = {
  TWILIO_ACCOUNT_SID: 'ACtest',
  TWILIO_AUTH_TOKEN: 'token',
  TWILIO_VERIFY_SERVICE_SID: 'VAtest',
};

describe('VERIFY_MODE', () => {
  it('twilio with all three variables parses', () => {
    const env = parseEnv({ ...BASE, VERIFY_MODE: 'twilio', ...TWILIO });
    expect(env.VERIFY_MODE).toBe('twilio');
    expect(env.TWILIO_VERIFY_SERVICE_SID).toBe('VAtest');
  });

  it.each(['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID'] as const)(
    'twilio without %s is rejected',
    (missing) => {
      const source: Record<string, string> = { ...BASE, VERIFY_MODE: 'twilio', ...TWILIO };
      delete source[missing];
      expect(() => parseEnv(source)).toThrow(missing);
    },
  );

  it('twilio with an empty variable is rejected', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'twilio', ...TWILIO, TWILIO_AUTH_TOKEN: '' })).toThrow();
  });

  it('dev without VERCEL_ENV parses', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'dev' }).VERIFY_MODE).toBe('dev');
  });

  it('dev with VERCEL_ENV set is rejected (any Vercel deployment)', () => {
    for (const vercel of ['production', 'preview', 'development']) {
      expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'dev', VERCEL_ENV: vercel })).toThrow(/VERIFY_MODE/);
    }
  });

  it('the retired value supabase is rejected', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'supabase' })).toThrow();
  });

  it('disabled and fake parse without Twilio variables', () => {
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'disabled' }).VERIFY_MODE).toBe('disabled');
    expect(parseEnv({ ...BASE, VERIFY_MODE: 'fake' }).VERIFY_MODE).toBe('fake');
  });

  it('SUPABASE_PUBLISHABLE_KEY is no longer required', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'disabled' })).not.toThrow();
  });
});
