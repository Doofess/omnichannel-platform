import { describe, expect, it } from 'vitest';
import { checkTarget, isStagingTarget, parseArgs, specFor, STAGING_PROJECT_REF } from '../src/args.js';
import { LANDMARK, STAGING } from '../src/spec.js';

const BRANCH = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c';
const LOCAL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const POOLER = 'postgresql://postgres.gjfthqplmcusedzpkcka@aws-1-eu-central-1.pooler.supabase.com:5432/postgres';

describe('parseArgs', () => {
  it('reads the command and manager name', () => {
    expect(parseArgs(['plan', '--manager-name', 'X'])).toEqual({ command: 'plan', managerName: 'X' });
  });

  it('reads apply with a confirm code', () => {
    expect(parseArgs(['apply', '--manager-name', 'X', '--confirm', '58f26f81'])).toEqual({
      command: 'apply',
      managerName: 'X',
      confirm: '58f26f81',
    });
  });

  it('needs a manager name', () => {
    expect(parseArgs(['plan'])).toHaveProperty('error');
  });

  it('refuses an unknown command', () => {
    expect(parseArgs(['delete', '--manager-name', 'X'])).toHaveProperty('error');
  });
});

describe('checkTarget', () => {
  it('lets a local database through without a confirm code', () => {
    expect(checkTarget(LOCAL, BRANCH, undefined)).toBe('ok');
  });

  it.each([undefined, 'deadbeef'])('needs the right confirm code elsewhere (%j)', (confirm) => {
    expect(checkTarget(POOLER, BRANCH, confirm)).toBe('CONFIRM_REQUIRED');
  });

  it('accepts the first 8 characters of the branch id', () => {
    expect(checkTarget(POOLER, BRANCH, '58f26f81')).toBe('ok');
  });
});

const REF = 'gjfthqplmcusedzpkcka';
const OTHER_REF = 'abcdefghijklmnopqrst';
const POOLER_HOST = 'aws-1-eu-central-1.pooler.supabase.com';
const DIRECT = `postgresql://postgres@db.${REF}.supabase.co:5432/postgres`;

describe('isStagingTarget', () => {
  it('knows the project ref from docs/INFRASTRUCTURE.md', () => {
    expect(STAGING_PROJECT_REF).toBe(REF);
  });

  it.each([
    DIRECT,
    `postgresql://postgres:secret@db.${REF}.supabase.co:5432/postgres`,
    `postgresql://postgres@DB.${REF.toUpperCase()}.SUPABASE.CO:5432/postgres`,
    `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres`,
    `postgresql://postgres.${REF}@${POOLER_HOST}:6543/postgres`,
    `postgresql://postgres.${REF}:p%40ss@${POOLER_HOST}:6543/postgres`,
  ])('is true for %s', (url) => {
    expect(isStagingTarget(url)).toBe(true);
  });

  it.each([
    ['the local stack', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'],
    ['another direct project', `postgresql://postgres@db.${OTHER_REF}.supabase.co:5432/postgres`],
    ['another project through the pooler', `postgresql://postgres.${OTHER_REF}@${POOLER_HOST}:5432/postgres`],
    ['the pooler with user postgres and the ref in the database name', `postgresql://postgres@${POOLER_HOST}:5432/${REF}`],
    ['the pooler with user postgres and the ref in the query', `postgresql://postgres@${POOLER_HOST}:5432/postgres?options=${REF}`],
    ['the pooler with user postgres and the ref as a query parameter', `postgresql://postgres@${POOLER_HOST}:5432/postgres?user=postgres.${REF}`],
    ['a direct host with a suffix', `postgresql://postgres@db.${REF}.supabase.co.example.com:5432/postgres`],
    ['the ref as a subdomain of another domain', `postgresql://postgres@${REF}.example.com:5432/postgres`],
    ['the ref host without the db prefix', `postgresql://postgres@${REF}.supabase.co:5432/postgres`],
    ['a deeper subdomain of the direct host', `postgresql://postgres@x.db.${REF}.supabase.co:5432/postgres`],
    ['a pooler-looking host on another domain', `postgresql://postgres.${REF}@aws-1-eu-central-1.pooler.supabase.com.example.com:5432/postgres`],
    ['a pooler-looking host that does not end in .pooler.supabase.com', `postgresql://postgres.${REF}@pooler.supabase.com.evil.test:5432/postgres`],
    ['a host that only contains .pooler.supabase.com in the middle', `postgresql://postgres.${REF}@x.pooler.supabase.comx:5432/postgres`],
    ['the ref as a prefix of the pooler user', `postgresql://postgres.${REF}x@${POOLER_HOST}:5432/postgres`],
    ['the ref after more user parts', `postgresql://postgres.${REF}.extra@${POOLER_HOST}:5432/postgres`],
    ['a pooler user without the postgres prefix', `postgresql://${REF}@${POOLER_HOST}:5432/postgres`],
    ['an empty string', ''],
    ['text that is not a URL', 'not a url'],
  ])('is false for %s', (_label, url) => {
    expect(isStagingTarget(url)).toBe(false);
  });
});

describe('specFor', () => {
  it('returns STAGING for a staging URL', () => {
    expect(specFor(DIRECT)).toBe(STAGING);
    expect(specFor(`postgresql://postgres.${REF}@${POOLER_HOST}:6543/postgres`)).toBe(STAGING);
  });

  it.each([LOCAL, `postgresql://postgres@db.${OTHER_REF}.supabase.co:5432/postgres`, '', 'not a url'])(
    'returns LANDMARK for %j',
    (url) => {
      expect(specFor(url)).toBe(LANDMARK);
    },
  );
});
