import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import {
  boundTarget,
  checkTarget,
  chooseSpec,
  connectOptions,
  extraQueryKeys,
  isLocalHost,
  isLocalTarget,
  isStagingTarget,
  LOCAL_STACK_PORT,
  parseArgs,
  STAGING_PROJECT_REF,
  USAGE,
} from '../src/args.js';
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

describe('chooseSpec', () => {
  const REFUSE_STAGING = 'Refused: staging takes the made-up details (D448). Remove --profile pilot.';
  const REFUSE_UNKNOWN =
    'Refused: this database is not recognised as staging. Add --profile pilot to write the real pilot details, or correct SETUP_DATABASE_URL.';
  const REMOTE = 'postgresql://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres';
  const LOOKALIKE = `postgresql://postgres@db.${'gjfthqplmcusedzpkcka'}.supabase.co.example.com:5432/postgres`;

  it.each([
    ['local, no flag', LOCAL, undefined, { spec: LANDMARK }],
    ['local, with the flag', LOCAL, 'pilot', { spec: LANDMARK }],
    ['localhost, no flag', 'postgresql://postgres@localhost:54322/postgres', undefined, { spec: LANDMARK }],
    ['the staging direct form, no flag', DIRECT, undefined, { spec: STAGING }],
    ['the staging direct form, with the flag', DIRECT, 'pilot', { refusal: REFUSE_STAGING }],
    ['the staging pooler form, no flag', POOLER, undefined, { spec: STAGING }],
    ['the staging pooler form on 6543, with the flag', `postgresql://postgres.${'gjfthqplmcusedzpkcka'}@aws-1-eu-central-1.pooler.supabase.com:6543/postgres`, 'pilot', { refusal: REFUSE_STAGING }],
    ['another project, no flag', REMOTE, undefined, { refusal: REFUSE_UNKNOWN }],
    ['another project, with the flag', REMOTE, 'pilot', { spec: LANDMARK }],
    ['a staging look-alike, no flag', LOOKALIKE, undefined, { refusal: REFUSE_UNKNOWN }],
    ['a staging look-alike, with the flag', LOOKALIKE, 'pilot', { spec: LANDMARK }],
    ['a value that is not a URL, no flag', 'not a url', undefined, { refusal: REFUSE_UNKNOWN }],
  ] as const)('%s', (_label, url, profile, expected) => {
    expect(chooseSpec(url, profile)).toEqual(expected);
  });

  it('hands back the shared specs, not copies', () => {
    expect(chooseSpec(DIRECT, undefined)).toEqual({ spec: STAGING });
    expect('spec' in chooseSpec(LOCAL, undefined) && (chooseSpec(LOCAL, undefined) as { spec: unknown }).spec).toBe(LANDMARK);
  });
});

describe('isLocalHost', () => {
  it.each(['127.0.0.1', 'localhost', '[::1]', '::1'])('is true for %s', (h) => expect(isLocalHost(h)).toBe(true));
  it.each(['db.example.com', '127.0.0.2', ''])('is false for %j', (h) => expect(isLocalHost(h)).toBe(false));
});

/** Port-forwards to staging or production: the loopback host, but not the local stack's port or user. */
const TUNNELS = [
  ['the direct port with a pooler user', `postgresql://postgres.${REF}@127.0.0.1:5432/postgres`],
  ['the pooler port with user postgres', 'postgresql://postgres@127.0.0.1:6543/postgres'],
  ['no port', 'postgresql://postgres@127.0.0.1/postgres'],
  ['the local port with a pooler user', `postgresql://postgres.${REF}:pw@127.0.0.1:54322/postgres`],
  ['the local port with an encoded dot in the user', `postgresql://postgres%2E${REF}@127.0.0.1:54322/postgres`],
] as const;

describe('isLocalTarget', () => {
  it('knows the port of [db] in supabase/config.toml', () => {
    const toml = readFileSync(fileURLToPath(new URL('../../../supabase/config.toml', import.meta.url)), 'utf8');
    const afterDb = toml.slice(toml.search(/^\[db\]\s*$/m) + 4);
    const section = afterDb.split(/^\[/m)[0] ?? '';
    const port = /^port\s*=\s*(\d+)/m.exec(section)?.[1];
    expect(port).toBeDefined();
    expect(LOCAL_STACK_PORT).toBe(Number(port));
  });

  it.each([
    LOCAL,
    'postgresql://postgres@localhost:54322/postgres',
    'postgresql://app_operator:pw@127.0.0.1:54322/postgres',
  ])('is true for %s', (raw) => {
    expect(isLocalTarget(new URL(raw))).toBe(true);
  });

  it.each([
    ...TUNNELS,
    ['a remote host on the local port', 'postgresql://postgres@db.example.com:54322/postgres'],
    ['the pooler', POOLER],
  ] as const)('is false for %s', (_label, raw) => {
    expect(isLocalTarget(new URL(raw))).toBe(false);
  });

  it('is false when the user cannot be decoded', () => {
    expect(isLocalTarget(new URL('postgresql://%zz@127.0.0.1:54322/postgres'))).toBe(false);
  });
});

describe('a tunnel through the loopback address is not the local stack', () => {
  const REFUSE_UNKNOWN =
    'Refused: this database is not recognised as staging. Add --profile pilot to write the real pilot details, or correct SETUP_DATABASE_URL.';

  it.each(TUNNELS)('chooseSpec refuses %s without --profile pilot', (_label, raw) => {
    expect(chooseSpec(raw, undefined)).toEqual({ refusal: REFUSE_UNKNOWN });
  });

  const STAGING_USER = TUNNELS.filter(([, raw]) => decodeURIComponent(new URL(raw).username).endsWith(`.${REF}`));
  const OTHER_USER = TUNNELS.filter(([, raw]) => !decodeURIComponent(new URL(raw).username).endsWith(`.${REF}`));

  it.each(STAGING_USER)('chooseSpec refuses --profile pilot for %s, whose user is a staging role', (_label, raw) => {
    expect(chooseSpec(raw, 'pilot')).toEqual({ refusal: 'Refused: staging takes the made-up details (D448). Remove --profile pilot.' });
  });

  it.each(OTHER_USER)('chooseSpec refuses --profile pilot for %s, a tunnel', (_label, raw) => {
    expect(chooseSpec(raw, 'pilot')).toEqual({
      refusal:
        "Refused: a loopback address other than the local stack (port 54322) is a tunnel, and tunnels are not supported (D491). Use the database's own address.",
    });
  });

  it.each([
    ['a tunnel to a direct host on 5432', 'postgresql://postgres@127.0.0.1:5432/postgres'],
    ['localhost on 6543', 'postgresql://postgres@localhost:6543/postgres'],
  ])('chooseSpec refuses --profile pilot for %s, whose user is plain postgres', (_label, raw) => {
    expect(chooseSpec(raw, 'pilot')).toEqual({
      refusal:
        "Refused: a loopback address other than the local stack (port 54322) is a tunnel, and tunnels are not supported (D491). Use the database's own address.",
    });
  });

  it('still takes the pilot details with --profile pilot for a remote host that is not staging', () => {
    expect(chooseSpec('postgresql://postgres.abcdefghijklmnopqrst@aws-1-eu-central-1.pooler.supabase.com:5432/postgres', 'pilot')).toEqual({
      spec: LANDMARK,
    });
  });

  it('refuses --profile pilot for any host whose user is a role of the staging project, in any case', () => {
    for (const raw of [
      `postgresql://app_operator.${REF}@127.0.0.1:6543/postgres`,
      `postgresql://POSTGRES.${REF.toUpperCase()}@pooler.example:5432/postgres`,
    ]) {
      expect(chooseSpec(raw, 'pilot')).toEqual({ refusal: 'Refused: staging takes the made-up details (D448). Remove --profile pilot.' });
    }
  });

  it('splits the tunnel list both ways', () => {
    expect(STAGING_USER.length).toBeGreaterThan(0);
    expect(OTHER_USER.length).toBeGreaterThan(0);
  });

  it.each(TUNNELS)('checkTarget needs the confirm code for %s', (_label, raw) => {
    expect(checkTarget(raw, BRANCH, undefined)).toBe('CONFIRM_REQUIRED');
    expect(checkTarget(raw, BRANCH, '58f26f81')).toBe('ok');
  });
});

describe('parseArgs --profile', () => {
  it('reads --profile pilot', () => {
    expect(parseArgs(['plan', '--manager-name', 'X', '--profile', 'pilot'])).toEqual({
      command: 'plan',
      managerName: 'X',
      profile: 'pilot',
    });
  });

  it.each(['staging', '', 'Pilot'])('refuses the profile %j with the usage', (value) => {
    expect(parseArgs(['plan', '--manager-name', 'X', '--profile', value])).toEqual({ error: USAGE });
  });

  it('prints the usage with the flag', () => {
    expect(USAGE).toBe(
      'Usage: pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <first 8 of the branch id>] [--profile pilot]',
    );
  });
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

describe('query keys', () => {
  it.each([
    ['user', `postgresql://postgres@${POOLER_HOST}:5432/postgres?user=postgres.abcdefghijklmnopqrst`],
    ['database', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?database=other`],
    ['options', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?options=x`],
    ['host', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?host=evil.example`],
    ['a user key next to sslmode', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?sslmode=require&user=postgres.abcdefghijklmnopqrst`],
    ['a repeated sslmode', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?sslmode=require&sslmode=disable`],
    ['a fragment', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres#x`],
    ['an empty fragment', `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres#`],
  ])('isStagingTarget is false for %s', (_label, url) => {
    expect(isStagingTarget(url)).toBe(false);
  });

  it.each([
    `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres?sslmode=require`,
    `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres`,
    `postgresql://postgres@db.${REF}.supabase.co:5432/postgres?sslmode=require`,
  ])('isStagingTarget stays true for %s', (url) => {
    expect(isStagingTarget(url)).toBe(true);
  });

  it('lists the keys other than sslmode', () => {
    expect(extraQueryKeys(new URL('postgresql://h/db?sslmode=require&user=x&options=y'))).toEqual(['user', 'options']);
    expect(extraQueryKeys(new URL('postgresql://h/db?sslmode=require'))).toEqual([]);
    expect(extraQueryKeys(new URL('postgresql://h/db'))).toEqual([]);
  });

  it('documents why: postgres.js sends an unknown query key as a startup parameter that overrides user', () => {
    const raw = `postgresql://postgres@${POOLER_HOST}:5432/postgres?user=postgres.abcdefghijklmnopqrst`;
    const options = postgres(raw, { ...boundTarget(new URL(raw)), max: 1 }).options;
    expect(options.user).toBe('postgres');
    // the startup message is { user, database, ...options.connection }, so this key wins
    expect(options.connection['user']).toBe('postgres.abcdefghijklmnopqrst');
  });
});

describe('connectOptions', () => {
  const REMOTE_URL = `postgresql://postgres.${REF}@${POOLER_HOST}:5432/postgres`;
  const ssl = (raw: string) => postgres(raw, connectOptions(new URL(raw))).options.ssl;

  it.each(['verify-full', 'verify-ca', 'VERIFY-FULL', 'Verify-Ca'])('gives a remote host with the stronger sslmode %s the documented verify-full', (mode) => {
    expect(ssl(`${REMOTE_URL}?sslmode=${mode}`)).toBe('verify-full');
  });

  it.each(['disable', 'allow', 'prefer', 'require'])('requires TLS for a remote host whose sslmode is %s', (mode) => {
    expect(ssl(`${REMOTE_URL}?sslmode=${mode}`)).toBe('require');
  });

  it('requires TLS for a remote host with no sslmode', () => {
    expect(ssl(REMOTE_URL)).toBe('require');
  });

  it('does not force TLS on the local stack', () => {
    expect(ssl(LOCAL)).toBe(false);
  });

  it.each([
    `postgresql://postgres.${REF}@127.0.0.1:5432/postgres`,
    'postgresql://postgres@127.0.0.1:6543/postgres',
  ])('requires TLS for a tunnel through the loopback address, %s', (raw) => {
    expect(ssl(raw)).toBe('require');
  });

  it('binds the target and keeps one connection', () => {
    const raw = `postgresql://postgres.${REF}:pw@${POOLER_HOST}:6543/postgres`;
    const o = postgres(raw, connectOptions(new URL(raw))).options;
    expect({ host: o.host, port: o.port, user: o.user, database: o.database, max: o.max }).toEqual({
      host: [POOLER_HOST],
      port: [6543],
      user: `postgres.${REF}`,
      database: 'postgres',
      max: 1,
    });
  });
});
