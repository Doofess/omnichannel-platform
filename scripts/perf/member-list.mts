// Times the member-list requests of a trainer against a LOCAL API host (D380 scope, plan L28). Signs in with the dev
// code (the API must run with VERIFY_MODE=dev; API_TIMING=1 adds the Server-Timing header this script summarises).
//   npx tsx scripts/perf/member-list.mts [--api <url>] [--phone <e164>] [--runs <n>] [--explain] [--owner-url <url>]
// It prints timings and plans only: never a token, a code, a name or a phone other than --phone.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { SignInCodeBody, SignInVerifyBody } from '../../packages/api-contract/src/index.js';

const USAGE = `Usage: npx tsx scripts/perf/member-list.mts [options]
  --api <url>        local API host, 127.0.0.1, localhost or [::1] only (default http://127.0.0.1:8790)
  --phone <e164>     the trainer's phone (default +972509700002)
  --runs <n>         measured runs per request (default 10)
  --explain          also print the member counts and the EXPLAIN plans of the trainee list (local database only)
  --owner-url <url>  owner connection for --explain (default the local stack)
  --help             this text`;

const LOCAL_OWNER = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const CODE = '123456';
const E164 = /^\+[1-9]\d{6,14}$/;

type Options = { api: string; phone: string; runs: number; explain: boolean; ownerUrl: string };

function parseArgs(argv: string[]): Options | 'help' | null {
  const o: Options = { api: 'http://127.0.0.1:8790', phone: '+972509700002', runs: 10, explain: false, ownerUrl: LOCAL_OWNER };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    const next = argv[i + 1];
    if (a === '--help' || a === '-h') return 'help';
    if (a === '--explain') o.explain = true;
    else if (a === '--api' && next !== undefined) (o.api = next.replace(/\/+$/, '')), (i += 1);
    else if (a === '--owner-url' && next !== undefined) (o.ownerUrl = next), (i += 1);
    else if (a === '--phone' && next !== undefined && E164.test(next)) (o.phone = next), (i += 1);
    else if (a === '--runs' && next !== undefined && /^\d+$/.test(next) && Number(next) >= 1) (o.runs = Number(next)), (i += 1);
    else return null;
  }
  return o;
}

const parsed = parseArgs(process.argv.slice(2));
if (parsed === 'help') {
  console.log(USAGE);
  process.exit(0);
}
if (parsed === null) {
  console.error(USAGE);
  process.exit(2);
}

const cfg: Options = parsed;

/** Whether [url] names this PC. Anything that does not parse is not local. */
function isLocal(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
  } catch {
    return false;
  }
}

// The first request asks for a sign-in code for --phone. On a deployed host that could send a real WhatsApp code,
// so nothing is sent anywhere but a local API host (issue 148).
if (!isLocal(cfg.api)) {
  console.error('--api only takes a local API host (127.0.0.1, localhost or [::1]): this script asks for a sign-in code.');
  process.exit(2);
}

async function call(method: string, path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
  const started = performance.now();
  const res = await fetch(`${cfg.api}${path}`, {
    method,
    // A local host that answers with a redirect is not followed anywhere else.
    redirect: 'error',
    headers: { ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  const ms = performance.now() - started;
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON: left null
  }
  return { status: res.status, json, ms, timing: res.headers.get('server-timing') };
}

const stop = (what: string, status: number, json: any): never => {
  console.error(`${what} failed: HTTP ${status}${typeof json?.error?.code === 'string' ? ` ${json.error.code}` : ''}`);
  process.exit(1);
};

// 1. Sign in with the dev code.
const install = randomUUID();
const codeBody = SignInCodeBody.parse({ phone_e164: cfg.phone, install_id: install, locale: 'he', client: 'android' });
const issued = await call('POST', '/api/v1/auth/sign-in/codes', { body: codeBody, headers: { 'idempotency-key': randomUUID() } });
if (issued.status !== 201) stop('Requesting a sign-in code', issued.status, issued.json);
const verifyBody = SignInVerifyBody.parse({ code: CODE, install_id: install });
const verified = await call('POST', `/api/v1/auth/sign-in/codes/${issued.json.data.challenge_id}/verify`, { body: verifyBody });
if (verified.status !== 200) stop('Verifying the sign-in code', verified.status, verified.json);
const token: string = verified.json.data.session.access_token;
const auth = { authorization: `Bearer ${token}` };

const me = await call('GET', '/api/v1/me', { headers: auth });
if (me.status !== 200) stop('Reading /me', me.status, me.json);
const branches: any[] = me.json.data.branches ?? [];
const pilot = branches.find((b) => typeof b.staff_id === 'string') ?? null;
if (pilot === null) {
  console.error('This phone has no staff grant at any branch.');
  process.exit(1);
}
const branchId: string = pilot.branch_id;
const staffId: string = pilot.staff_id;
const branchHeaders = { ...auth, 'x-acting-role': 'trainer' };
const base = `/api/v1/branches/${branchId}`;

// 2. The first trainee's first two letters (a search term); the name stays in memory and is never printed.
const first = await call('GET', `${base}/members?assigned_trainer_id=${staffId}&limit=1`, { headers: branchHeaders });
if (first.status !== 200) stop('Reading the first trainee', first.status, first.json);
const firstName: string = first.json.data[0]?.display_name ?? '';
const term = Array.from(firstName).slice(0, 2).join('');

const requests: { label: string; path: string }[] = [
  { label: 'me/card', path: `${base}/me/card` },
  { label: 'trainees', path: `${base}/members?assigned_trainer_id=${staffId}` },
  ...(term === ''
    ? []
    : [{ label: 'trainees+search', path: `${base}/members?assigned_trainer_id=${staffId}&search=${encodeURIComponent(term)}` }]),
  { label: 'all members', path: `${base}/members` },
];

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const p95 = (v: number[]) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.ceil(v.length * 0.95) - 1)]!;
const f = (n: number) => n.toFixed(1);

/** `verify;dur=0.4, main;dur=9, stmts;desc="27 serial", total;dur=45.1` -> durations by phase and the statement text. */
function parseTiming(h: string): { phases: Map<string, number>; stmts: string | null } {
  const phases = new Map<string, number>();
  let stmts: string | null = null;
  for (const part of h.split(',')) {
    const name = part.split(';')[0]!.trim();
    if (name === '') continue;
    const desc = /desc="([^"]*)"/.exec(part)?.[1];
    const dur = /dur=([\d.]+)/.exec(part)?.[1];
    if (name === 'stmts') stmts = desc ?? null;
    else if (dur !== undefined) phases.set(name, Number(dur));
  }
  return { phases, stmts };
}

console.log(`branch requests as trainer, ${cfg.runs} runs after 2 warm-ups (ms)`);
for (const r of requests) {
  for (let i = 0; i < 2; i += 1) await call('GET', r.path, { headers: branchHeaders });
  const totals: number[] = [];
  const perPhase = new Map<string, number[]>();
  const stmts = new Set<string>();
  let missing = false;
  let status = 0;
  for (let i = 0; i < cfg.runs; i += 1) {
    const res = await call('GET', r.path, { headers: branchHeaders });
    status = res.status;
    totals.push(res.ms);
    if (res.timing === null) {
      missing = true;
      continue;
    }
    const t = parseTiming(res.timing);
    for (const [k, v] of t.phases) perPhase.set(k, [...(perPhase.get(k) ?? []), v]);
    if (t.stmts !== null) stmts.add(t.stmts);
  }
  console.log(`\n${r.label} (HTTP ${status})`);
  console.log(`  total  min ${f(Math.min(...totals))}  median ${f(median(totals))}  p95 ${f(p95(totals))}`);
  if (missing && perPhase.size === 0) console.log('  no Server-Timing');
  else {
    console.log(`  phases (median) ${[...perPhase].map(([k, v]) => `${k} ${f(median(v))}`).join('  ')}`);
    console.log(`  statements ${stmts.size === 0 ? 'not reported' : [...stmts].join(' / ')}`);
  }
}

// 3. EXPLAIN, local only: the trainee list as the API runs it (row policies on) and as the owner (policies off).
if (cfg.explain) {
  if (!isLocal(cfg.ownerUrl)) {
    console.error('--explain only runs against the local database.');
    process.exit(2);
  }
  // drizzle-orm is a dependency of apps/api, not of the repo root: take the copy the API's own code uses.
  const { sql, PgDialect } = (await import('../../apps/api/node_modules/drizzle-orm/pg-core/index.js').then(async (pg: any) => ({
    PgDialect: pg.PgDialect,
    sql: (await import('../../apps/api/node_modules/drizzle-orm/index.js')).sql,
  }))) as any;
  const { MEMBER_COLUMNS, MEMBER_FROM } = await import('../../apps/api/src/members/project.js');
  // Mirrors loadMemberViews (the viewer id column) and the route's trainer filter with its prefilter (L28 Task 4).
  const list = sql`select ${MEMBER_COLUMNS}, (select app.actor_staff_id()::text) as viewer_id from ${MEMBER_FROM}
    where ta.trainer_staff_id = ${staffId}::uuid
      and m.id in (select a.member_id from app.trainer_assignments a
        where a.organization_id = (select app.ctx_org()) and a.branch_id = (select app.ctx_branch())
          and a.trainer_staff_id = ${staffId}::uuid
          and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))
    order by app.shown_name(c.name_he, c.name_en), m.id limit 51`;
  const q = new PgDialect().sqlToQuery(list) as { sql: string; params: unknown[] };

  const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as { sub: string; session_id: string };
  const owner = postgres(cfg.ownerUrl, { max: 1, connect_timeout: 3, onnotice: () => {} });
  try {
    const [org] = await owner<{ organization_id: string }[]>`select organization_id::text as organization_id from app.branches where id = ${branchId}::uuid`;
    const [total] = await owner<{ n: number }[]>`select count(*)::int as n from app.member_records where branch_id = ${branchId}::uuid`;
    console.log(`\nmembers in the branch: ${total!.n}`);
    const per = await owner<{ trainer: string; n: number }[]>`
      select row_number() over (order by count(*) desc, ta.trainer_staff_id)::text as trainer, count(*)::int as n
        from app.member_records m
        join app.trainer_assignments ta on ta.member_id = m.id and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())
       where m.branch_id = ${branchId}::uuid
       group by ta.trainer_staff_id order by n desc`;
    console.log(`members per trainer (current assignments): ${per.map((p) => p.n).join(', ')}`);

    const plan = async (label: string, asApiRole: boolean) => {
      const rows = await owner.begin(async (tx) => {
        if (asApiRole) await tx.unsafe('set local role app_api');
        // The same values the API sets per request (apps/api/src/db/client.ts), bound, never concatenated. The owner
        // plan sets them too: the prefilter reads the branch context.
        await tx.unsafe(
          `select set_config('app.account_id', $1, true), set_config('app.session_id', $2, true),
                  set_config('app.acting_role', $3, true), set_config('app.org_id', $4, true),
                  set_config('app.branch_id', $5, true), set_config('app.viewer_lang', $6, true)`,
          [claims.sub, claims.session_id, 'trainer', org!.organization_id, branchId, 'he'],
        );
        return tx.unsafe<{ 'QUERY PLAN': string }[]>(`explain (analyze, buffers, verbose) ${q.sql}`, q.params as any[]);
      });
      console.log(`\nEXPLAIN ${label}`);
      for (const r of rows) console.log(r['QUERY PLAN']);
    };
    await plan('as app_api with the trainer context (row policies on)', true);
    await plan('as owner (row policies off)', false);
  } finally {
    await owner.end({ timeout: 5 });
  }
}
