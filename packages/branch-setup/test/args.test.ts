import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { boundTarget, checkTarget, isStagingTarget, parseArgs, specFor, STAGING_PROJECT_REF } from '../src/args.js';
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

/** URLs the WHATWG parser and postgres.js read differently (postgres.js cuts the host after the first '@', decodes it, and splits it at commas). */
const TAB = String.fromCharCode(9);
const LF = String.fromCharCode(10);
const E_ACUTE = String.fromCharCode(233);
const SPLIT_PARSE = [
  ['an encoded comma in the host', `postgresql://postgres.${REF}@evil.example%2C${POOLER_HOST}:5432/postgres`],
  ['an unencoded comma in the host', `postgresql://postgres.${REF}@evil.example,${POOLER_HOST}:5432/postgres`],
  ['an encoded slash in the host', `postgresql://postgres@db.${REF}.supabase.co%2Fx:5432/postgres`],
  ['an encoded at sign in the host', `postgresql://postgres.${REF}@evil.example%40${POOLER_HOST}:5432/postgres`],
  ['a comma ending the user part', `postgresql://postgres.${REF}:pw@evil.example,@${POOLER_HOST}:5432/postgres`],
  ['a second at sign in the authority', `postgresql://postgres.${REF}:p@evil.example@${POOLER_HOST}:5432/postgres`],
  ['a tab inside the host', `postgresql://postgres.${REF}@evil.example${TAB}.pooler.supabase.com:5432/postgres`],
  ['a newline inside the host', `postgresql://postgres.${REF}@evil.example${LF}.pooler.supabase.com:5432/postgres`],
  ['a non-ASCII letter in the host', `postgresql://postgres@db.${REF}.supabase.c${E_ACUTE}:5432/postgres`],
  ['a trailing dot', `postgresql://postgres@db.${REF}.supabase.co.:5432/postgres`],
  ['an empty label', `postgresql://postgres@db..${REF}.supabase.co:5432/postgres`],
] as const;

describe('isStagingTarget and the connection read one target', () => {
  it.each(SPLIT_PARSE)('is false for %s', (_label, url) => {
    expect(isStagingTarget(url)).toBe(false);
  });

  const TWO_PARSES = `postgresql://postgres.${REF}:pw@evil.example,@${POOLER_HOST}:5432/postgres`;
  const OPTIONS = { max: 1, connect_timeout: 10, onnotice: () => {} };

  it('shows why: without bound options postgres.js would connect to evil.example first', () => {
    // postgres.js opens nothing until the first query, so reading its parsed options needs no database.
    expect(new URL(TWO_PARSES).hostname).toBe(POOLER_HOST);
    expect(postgres(TWO_PARSES, OPTIONS).options.host[0]).toBe('evil.example');
  });

  it.each([
    TWO_PARSES,
    `postgresql://postgres.${REF}:p@evil.example@${POOLER_HOST}:5432/postgres`,
    `postgresql://postgres.${REF}@${POOLER_HOST}:6543/postgres`,
  ])('binds the options to the one WHATWG parse of %s', (raw) => {
    const url = new URL(raw);
    const bound = boundTarget(url);
    const o = postgres(url.toString(), { ...bound, ...OPTIONS }).options;
    expect(o.host).toEqual([POOLER_HOST]);
    expect(o.port).toEqual([bound.port]);
    expect(o.user).toBe(`postgres.${REF}`);
    expect(o.database).toBe('postgres');
  });
});

describe('boundTarget', () => {
  it('reads host, port, decoded user and decoded database from the URL', () => {
    expect(boundTarget(new URL('postgresql://u%40x:pw@example.test:6543/my%20db'))).toEqual({
      host: 'example.test',
      port: 6543,
      username: 'u@x',
      database: 'my db',
    });
  });

  it('defaults the port to 5432 and the database to postgres', () => {
    expect(boundTarget(new URL('postgresql://postgres@127.0.0.1'))).toEqual({
      host: '127.0.0.1',
      port: 5432,
      username: 'postgres',
      database: 'postgres',
    });
  });
});

describe('isStagingTarget refuses what postgres.js or the CLIs cannot read', () => {
  it.each([
    ['a malformed percent-encoding in the user, direct host', `postgresql://%zz@db.${REF}.supabase.co:5432/postgres`],
    ['a malformed percent-encoding in the user, pooler', `postgresql://postgres.${REF}%zz@${POOLER_HOST}:5432/postgres`],
    ['a malformed percent-encoding in the database, direct host', `postgresql://postgres@db.${REF}.supabase.co:5432/%zz`],
    ['a malformed percent-encoding in the database, pooler', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/%zz`],
  ])('is false for %s', (_label, url) => {
    expect(isStagingTarget(url)).toBe(false);
  });

  it.each(['http', 'https', 'ftp'])('is false for the scheme %s with the staging host', (scheme) => {
    expect(isStagingTarget(`${scheme}://postgres@db.${REF}.supabase.co:5432/postgres`)).toBe(false);
  });

  it.each(['postgres', 'postgresql'])('is true for the scheme %s', (scheme) => {
    expect(isStagingTarget(`${scheme}://postgres@db.${REF}.supabase.co:5432/postgres`)).toBe(true);
  });
});
