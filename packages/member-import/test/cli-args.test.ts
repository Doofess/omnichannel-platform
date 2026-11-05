import { describe, expect, it } from 'vitest';
import { requireConfirm } from '../src/cli.js';
import { ImportCliError } from '../src/output.js';

const BRANCH = '3f2a9c1e-7b64-4d0a-8e55-0c1d2e3f4a5b';
const POOLER = 'postgresql://u:x@aws-0-eu-central-1.pooler.supabase.com:5432/postgres';

describe('requireConfirm', () => {
  it.each([
    ['postgresql://app_operator:x@127.0.0.1:54322/postgres', undefined, 'ok'],
    ['postgresql://u:x@localhost/p', undefined, 'ok'],
    ['postgresql://u:x@[::1]:5432/p', undefined, 'ok'],
    [POOLER, undefined, 'CONFIRM_REQUIRED'],
    [POOLER, 'deadbeef', 'CONFIRM_REQUIRED'],
    [POOLER, BRANCH.slice(0, 8), 'ok'],
  ])('require_confirm_%s_%s', (url, confirm, expected) => {
    const run = (): void => requireConfirm(url, BRANCH, confirm);
    if (expected === 'ok') {
      expect(run).not.toThrow();
    } else {
      expect(run).toThrow(expect.objectContaining({ code: expected }));
      expect(run).toThrow(ImportCliError);
    }
  });

  it('a_malformed_url_is_a_usage_error_that_does_not_echo_it', () => {
    let thrown: unknown;
    try {
      requireConfirm('not a url with secret-pw', BRANCH, undefined);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: 'USAGE' });
    expect(String((thrown as Error).message)).not.toContain('secret-pw');
  });
});
