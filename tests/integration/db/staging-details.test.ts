import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { runSetup } from '../../../packages/branch-setup/src/setup.js';
import { LANDMARK, STAGING, type SetupSpec } from '../../../packages/branch-setup/src/spec.js';
import { stagingMain } from '../../../packages/branch-setup/src/staging-cli.js';
import { PUBLIC_FIELDS, replaceWithMadeUp, type StagingStep } from '../../../packages/branch-setup/src/staging.js';
import { DATABASE_URL, owner } from './support/db.js';
import { seedBranch, seedBranchIn, seedBranchProfile, seedMedia, seedStaff, type Branch } from './support/fixtures.js';
import { IMPORT_URL } from './support/imports.js';

const OPERATOR = randomUUID();
const MANAGER = { phone: '+972501234567', name: 'מנהל בדיקה' };

// The values the test puts on the branch and must never see again after the command.
const LAT = '32.070812';
const LNG = '34.781234';
const PLACE = 'ChIJ-synthetic-place-id';
const SERVICE = '+972501110002';

type Built = {
  b: Branch;
  /** The real-looking spec the fixture was created with. */
  real: SetupSpec;
  /** The made-up spec under test, with the same fresh ids. */
  spec: SetupSpec;
  staffId: string;
  media: { background: string; gallery: string[]; small: string };
};

/** A fresh organization and branch (as the setup command makes them) filled with the real-looking public details, a map pin and photos. */
async function build(): Promise<Built> {
  const real: SetupSpec = { ...LANDMARK, orgId: randomUUID(), branchId: randomUUID() };
  await runSetup(owner, real, MANAGER, { apply: true, operatorId: OPERATOR });
  const b: Branch = { orgId: real.orgId, branchId: real.branchId };
  const staffId = await seedStaff(b.orgId);
  const background = await seedMedia(b, 'branch_background');
  const g1 = await seedMedia(b, 'branch_gallery');
  const g2 = await seedMedia(b, 'branch_gallery', { small: {} });
  await owner`
    update app.branch_profiles
       set latitude = ${LAT}, longitude = ${LNG}, google_place_id = ${PLACE},
           location_verified_by_staff_id = ${staffId}, location_verified_at = now(),
           customer_service_phone_e164 = ${SERVICE},
           background_media_id = ${background.id}, gallery_media_ids = ${owner.array([g1.id, g2.id])}::uuid[]
     where branch_id = ${b.branchId}`;
  return {
    b,
    real,
    spec: { ...STAGING, orgId: b.orgId, branchId: b.branchId },
    staffId,
    media: { background: background.id, gallery: [g1.id, g2.id], small: g2.smallId! },
  };
}

/** Every row the command may touch, as JSON, for before/after comparisons. */
async function snapshot(x: Built): Promise<unknown> {
  const [r] = await owner<{ s: unknown }[]>`
    select jsonb_build_object(
      'org', (select to_jsonb(o) from app.organizations o where o.id = ${x.b.orgId}),
      'branch', (select to_jsonb(b) from app.branches b where b.id = ${x.b.branchId}),
      'profile', (select to_jsonb(p) from app.branch_profiles p where p.branch_id = ${x.b.branchId}),
      'media', (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]'::jsonb) from app.media_objects m where m.branch_id = ${x.b.branchId}),
      'hours', (select coalesce(jsonb_agg(to_jsonb(h) order by h.id), '[]'::jsonb) from app.branch_opening_hours h where h.branch_id = ${x.b.branchId})
    ) as s`;
  return r!.s;
}

const text = (steps: StagingStep[]): string => steps.map((s) => `${s.kind} ${s.what}`).join('\n');
const group = (steps: StagingStep[], start: string): StagingStep => steps.find((s) => s.what.startsWith(start))!;

describe('replaceWithMadeUp', () => {
  it('plan writes nothing and prints no old value', async () => {
    const x = await build();
    const before = await snapshot(x);

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: false });

    expect(await snapshot(x)).toEqual(before);
    expect(steps.some((s) => s.kind === 'change')).toBe(true);
    const printed = text(steps);
    for (const old of [
      LANDMARK.orgName, LANDMARK.nameHe, LANDMARK.nameEn, LANDMARK.whatsapp, LANDMARK.addressHe, LANDMARK.addressEn,
      LAT, LNG, PLACE, SERVICE, '32.07', '34.78',
    ]) {
      expect(printed).not.toContain(old);
    }
  });

  it('apply replaces every public value', async () => {
    const x = await build();
    const hoursBefore = await owner`select weekday, local_start::text, local_end::text from app.branch_opening_hours where branch_id = ${x.b.branchId} order by weekday, local_start`;

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    expect(steps.map((s) => s.kind)).not.toContain('keep');
    const [org] = await owner`select name from app.organizations where id = ${x.b.orgId}`;
    expect(org!['name']).toBe('Example Gym');
    const [br] = await owner`select name_he, name_en, whatsapp_phone_e164 from app.branches where id = ${x.b.branchId}`;
    expect(br).toEqual({ name_he: 'סניף לדוגמה', name_en: 'Example Branch', whatsapp_phone_e164: '+12025550123' });
    const [p] = await owner`select * from app.branch_profiles where branch_id = ${x.b.branchId}`;
    expect(p).toMatchObject({
      address_he: 'רחוב הדוגמה 1, עיר לדוגמה',
      address_en: '1 Example Street, Example City',
      latitude: null,
      longitude: null,
      google_place_id: null,
      location_verified_by_staff_id: null,
      location_verified_at: null,
      customer_service_phone_e164: null,
      background_media_id: null,
      gallery_media_ids: [],
    });
    const media = await owner<{ id: string; state: string; retired_at: Date | null }[]>`
      select id::text, state, retired_at from app.media_objects where branch_id = ${x.b.branchId}`;
    expect(media.map((m) => m.id).sort()).toEqual([x.media.background, ...x.media.gallery, x.media.small].sort());
    for (const m of media) {
      expect(m.state).toBe('retired');
      expect(m.retired_at).not.toBeNull();
    }
    // three linked photos; their small version is retired by the same statement but is not counted
    expect(group(steps, 'branch photos').what).toBe('branch photos (3 retired)');
    expect(media).toHaveLength(4);
    // the opening hours are the real ones, untouched
    const hoursAfter = await owner`select weekday, local_start::text, local_end::text from app.branch_opening_hours where branch_id = ${x.b.branchId} order by weekday, local_start`;
    expect(hoursAfter).toEqual(hoursBefore);
    expect(hoursAfter).toHaveLength(LANDMARK.hours.length);
    // what the public routes read
    const info = await owner`select * from app.public_branch_info(${x.b.branchId})`;
    expect(info).toHaveLength(1);
    const publicText = JSON.stringify(info);
    for (const old of [LANDMARK.nameHe, LANDMARK.nameEn, LANDMARK.whatsapp, LANDMARK.addressHe, LANDMARK.addressEn, PLACE, SERVICE, '32.07']) {
      expect(publicText).not.toContain(old);
    }
    for (const id of [x.media.background, ...x.media.gallery, x.media.small]) expect(publicText).not.toContain(id);
    expect(info[0]).toMatchObject({ background_media_id: null, background_object_path: null, gallery: [] });
    const list = await owner`select name_he, name_en from app.public_branches() where branch_id = ${x.b.branchId}`;
    expect(list).toEqual([{ name_he: 'סניף לדוגמה', name_en: 'Example Branch' }]);
  });

  it('a second apply changes nothing', async () => {
    const x = await build();
    await replaceWithMadeUp(owner, x.spec, { apply: true });
    const before = await snapshot(x);

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    expect(steps.filter((s) => s.kind !== 'attention').map((s) => s.kind)).toEqual(['keep', 'keep', 'keep', 'keep']);
    expect(await snapshot(x)).toEqual(before);
  });

  it('sets back a value edited after the first run', async () => {
    const x = await build();
    await replaceWithMadeUp(owner, x.spec, { apply: true });
    await owner`update app.branch_profiles set address_en = 'Edited in the app' where branch_id = ${x.b.branchId}`;

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    expect(group(steps, 'branch profile').kind).toBe('change');
    expect(group(steps, 'organization name').kind).toBe('keep');
    const [p] = await owner`select address_en from app.branch_profiles where branch_id = ${x.b.branchId}`;
    expect(p!['address_en']).toBe(STAGING.addressEn);
  });

  it('keeps the branch profile version when only the names change', async () => {
    const x = await build();
    await replaceWithMadeUp(owner, x.spec, { apply: true });
    await owner`update app.branches set name_en = 'Edited in the app' where id = ${x.b.branchId}`;
    const [before] = await owner`select version from app.branch_profiles where branch_id = ${x.b.branchId}`;

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    expect(group(steps, 'branch names').kind).toBe('change');
    expect(group(steps, 'branch profile').kind).toBe('keep');
    const [after] = await owner`select version from app.branch_profiles where branch_id = ${x.b.branchId}`;
    expect(after!['version']).toBe(before!['version']);
  });

  it('names other public branches and leaves them alone', async () => {
    const x = await build();
    const other = await seedBranch();
    await seedBranchProfile(other);
    const demo = await seedBranch();
    await seedBranchProfile(demo);
    const noProfile = await seedBranch();
    await owner`update app.organizations set is_demo = true where id = ${demo.orgId}`;
    const inactive = await seedBranch();
    await seedBranchProfile(inactive);
    await owner`update app.branches set status = 'inactive' where id = ${inactive.branchId}`;
    const snap = async (c: Branch) => owner`
      select to_jsonb(o) as o, to_jsonb(b) as b from app.organizations o join app.branches b on b.organization_id = o.id where b.id = ${c.branchId}`;
    const sibling = await seedBranchIn(x.b.orgId);
    await seedBranchProfile(sibling);
    const before = await snap(other);
    const siblingRows = async () => owner`
      select to_jsonb(b) as b, (select to_jsonb(p) from app.branch_profiles p where p.branch_id = b.id) as p
        from app.branches b where b.id = ${sibling.branchId}`;
    const siblingBefore = await siblingRows();

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    const attention = steps.filter((s) => s.kind === 'attention');
    const siblingLine = attention.filter((s) => s.what.includes(sibling.branchId));
    expect(siblingLine).toHaveLength(1);
    expect(siblingLine[0]!.what).toBe(
      `other active branch ${sibling.branchId} of the pilot organization ${x.b.orgId} is public: its page shows the organization's name, which this command sets to the made-up one, and its own details are not changed`,
    );
    expect(siblingLine[0]!.what).not.toContain('is public and was not changed');
    expect(await siblingRows()).toEqual(siblingBefore);
    const otherLine = attention.find((s) => s.what.includes(other.branchId))!;
    expect(otherLine.what).toBe(`other active branch ${other.branchId} of organization ${other.orgId} is public and was not changed`);
    expect(attention.some((s) => s.what.includes(other.branchId) && s.what.includes(other.orgId))).toBe(true);
    expect(attention.some((s) => s.what.includes(demo.branchId))).toBe(false);
    expect(attention.some((s) => s.what.includes(inactive.branchId))).toBe(false);
    // app.public_branches() lists only branches with a profile row, so a branch without one is not public and not named
    expect(attention.some((s) => s.what.includes(noProfile.branchId))).toBe(false);
    expect(attention.some((s) => s.what.includes(x.b.branchId))).toBe(false);
    expect(await snap(other)).toEqual(before);
  });

  it('waits for the profile row lock, so a photo linked in between cannot be missed', async () => {
    const x = await build();
    await replaceWithMadeUp(owner, x.spec, { apply: true });
    const holder = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
    const impatient = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const holding = holder.begin(async (tx) => {
        await tx`select 1 from app.branch_profiles where branch_id = ${x.b.branchId} for update`;
        locked();
        await held;
      });
      await lockTaken;
      // Everything is already made up, so no UPDATE would need the row: only the locking read can wait for it.
      await expect(replaceWithMadeUp(impatient, x.spec, { apply: true, lockTimeoutMs: 500 })).rejects.toMatchObject({ code: '55P03' });
      release();
      await holding;
      const steps = await replaceWithMadeUp(impatient, x.spec, { apply: true, lockTimeoutMs: 500 });
      expect(steps.filter((s) => s.kind !== 'attention').map((s) => s.kind)).toEqual(['keep', 'keep', 'keep', 'keep']);
    } finally {
      await holder.end({ timeout: 1 });
      await impatient.end({ timeout: 1 });
    }
  });

  it.each([0, -1, 1.5, Number.NaN, 2_147_483_648])('refuses a lock timeout of %s and writes nothing', async (lockTimeoutMs) => {
    const x = await build();
    const before = await snapshot(x);
    await expect(replaceWithMadeUp(owner, x.spec, { apply: true, lockTimeoutMs })).rejects.toThrow(/lock timeout/i);
    expect(await snapshot(x)).toEqual(before);
  });

  it('retires a photo whose small version is not attached, and leaves that small row alone', async () => {
    const x = await build();
    const photo = await seedMedia(x.b, 'branch_gallery', { small: { state: 'pending' } });
    await owner`
      update app.branch_profiles set gallery_media_ids = gallery_media_ids || ${photo.id}::uuid
       where branch_id = ${x.b.branchId}`;

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    expect(group(steps, 'branch photos').what).toBe('branch photos (4 retired)');
    const rows = await owner<{ id: string; state: string }[]>`
      select id::text, state from app.media_objects where id in (${photo.id}, ${photo.smallId!})`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.state]))).toEqual({ [photo.id]: 'retired', [photo.smallId!]: 'pending' });
    const info = await owner`select * from app.public_branch_info(${x.b.branchId})`;
    expect(info[0]).toMatchObject({ gallery: [], background_object_path: null, background_small_object_path: null });
    expect(JSON.stringify(info)).not.toContain(photo.objectPath);
    expect(JSON.stringify(info)).not.toContain(photo.smallObjectPath!);
  });

  it('reports audit rows and saved responses that hold earlier values, and changes none of them', async () => {
    const x = await build();
    const [profile] = await owner<{ id: string }[]>`select id::text from app.branch_profiles where branch_id = ${x.b.branchId}`;
    const op = async (kind: string) => {
      const [row] = await owner<{ id: string }[]>`
        insert into app.api_operations
          (organization_id, branch_id, request_principal_id, operation_kind, idempotency_key, request_hash, state, http_status,
           result_reference, replay_until)
        values (${x.b.orgId}, ${x.b.branchId}, ${randomUUID()}, ${kind}, ${randomUUID()}, ${Buffer.from('h')}, 'succeeded', 200,
                ${JSON.stringify({ branch: { info: { address_en: 'Old Real Street 9' } } })}::text::jsonb, now() + interval '1 day')
        returning id::text`;
      return row!.id;
    };
    const update = await op('branch_info.update');
    const location = await op('branch_info.location');
    const unrelated = await op('appointments.create');
    for (const [operation, action] of [[update, 'branch_info.update'], [location, 'branch_info.location'], [update, 'branch_info.gallery']] as const) {
      await owner`
        insert into app.audit_log
          (organization_id, branch_id, subject_kind, subject_id, action, actor_role, operation_id, before_redacted, after_redacted)
        values (${x.b.orgId}, ${x.b.branchId}, 'branch_profile', ${profile!.id}, ${action}, 'manager', ${operation},
                ${JSON.stringify({ address_en: 'Old Real Street 9', lat: 32.0708 })}::text::jsonb, '{}'::jsonb)`;
    }
    expect(unrelated).not.toBe(update);
    const rows = async () => owner`
      select (select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb) from app.audit_log a where a.branch_id = ${x.b.branchId}) as audits,
             (select coalesce(jsonb_agg(to_jsonb(o) order by o.id), '[]'::jsonb) from app.api_operations o where o.branch_id = ${x.b.branchId}) as ops`;
    const before = await rows();

    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });

    // the audit rows of the profile (three), and the saved responses of the branch-info operations (two, not the unrelated one)
    const line = steps.find((s) => s.what.includes('audit rows'));
    expect(line).toEqual({
      kind: 'attention',
      what: '3 audit rows and 2 saved responses of the branch profile hold earlier values; they are not public and were not changed',
    });
    expect(text(steps)).not.toContain('Old Real Street');
    expect(await rows()).toEqual(before);
  });

  it('adds no audit-rows line when there are none', async () => {
    const x = await build();
    const steps = await replaceWithMadeUp(owner, x.spec, { apply: true });
    expect(steps.some((s) => s.what.includes('audit rows'))).toBe(false);
  });

  it('refuses when the branch is not there', async () => {
    const spec = { ...STAGING, orgId: randomUUID(), branchId: randomUUID() };
    await expect(replaceWithMadeUp(owner, spec, { apply: true })).rejects.toThrow('NO_BRANCH');
  });

  it('does nothing to a branch whose profile row does not exist yet, besides the names', async () => {
    const b = await seedBranch();
    const spec = { ...STAGING, orgId: b.orgId, branchId: b.branchId };
    const steps = await replaceWithMadeUp(owner, spec, { apply: true });
    expect(group(steps, 'branch names').kind).toBe('change');
    expect(await owner`select 1 from app.branch_profiles where branch_id = ${b.branchId}`).toHaveLength(0);
  });

  describe('as a non-owner login', () => {
    const operator = postgres(IMPORT_URL, { max: 1, onnotice: () => {} });
    afterAll(() => operator.end({ timeout: 1 }));

    it('refuses a login that is not the owner', async () => {
      const x = await build();
      await expect(replaceWithMadeUp(operator, x.spec, { apply: true })).rejects.toThrow('NOT_OWNER');
    });
  });

  it('the public page returns only fields this command covers', async () => {
    // Every output column of the public branch functions, from the catalog: a later migration that adds one shows up here.
    const rows = await owner<{ n: string }[]>`
      select distinct u.n
        from pg_proc p
        cross join lateral (select unnest(p.proargnames) as n, unnest(p.proargmodes) as m) u
       where p.pronamespace = 'app'::regnamespace and p.proname in ('public_branch_info', 'public_branches') and u.m = 't'`;
    const returned = rows.map((r) => r.n).filter((n) => n !== 'branch_id' && n !== 'version');
    // The page is read through functions that return typed columns (no JSON object), so the catalog lists them all.
    expect(returned.length).toBeGreaterThan(10);
    // Fields the command checks that are not columns of the public functions: the organization's name and who/when verified the pin.
    const notOnPage = new Set(['organization_name', 'location_verified_by_staff_id', 'location_verified_at']);
    const covered = PUBLIC_FIELDS.filter((f) => !notOnPage.has(f));
    const uncovered = returned.filter((n) => !covered.includes(n));
    const stale = covered.filter((n) => !returned.includes(n));
    expect(
      { uncovered, stale },
      'The public branch page changed. Extend PUBLIC_FIELDS and replaceWithMadeUp in packages/branch-setup/src/staging.ts so the command sets or clears every public field (D448), then update this test.',
    ).toEqual({ uncovered: [], stale: [] });
  });
});

describe('stagingMain', () => {
  const lines: string[] = [];
  const run = async (
    argv: string[],
    url: string | undefined,
    deps?: { isStaging: (u: string) => boolean; spec: SetupSpec; lockTimeoutMs?: number },
  ) => {
    lines.length = 0;
    const code = await stagingMain(argv, { SETUP_DATABASE_URL: url }, (l) => lines.push(l), deps);
    return code;
  };
  const REFUSED = 'Refused: this command runs only against the staging project (gjfthqplmcusedzpkcka).';

  it.each([
    ['the local stack', DATABASE_URL],
    ['a closed port', 'postgresql://postgres@127.0.0.1:1/postgres'],
    ['a production-looking host', 'postgresql://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres'],
    ['a look-alike of the staging host', 'postgresql://postgres@db.gjfthqplmcusedzpkcka.supabase.co.example.com:5432/postgres'],
  ])('refuses %s with the default guard, before connecting', async (_label, url) => {
    expect(await run(['apply'], url)).toBe(2);
    expect(lines).toEqual([REFUSED]);
  });

  it.each([
    ['a user key', 'postgresql://postgres@127.0.0.1:1/postgres?user=other'],
    ['a database key', 'postgresql://postgres@127.0.0.1:1/postgres?database=other'],
    ['sslmode with another key', 'postgresql://postgres@127.0.0.1:1/postgres?sslmode=require&options=x'],
  ])('refuses %s in the query, before connecting', async (_label, url) => {
    const x = await build();
    const refused = 'Refused: SETUP_DATABASE_URL may carry only sslmode after the "?".';
    expect(await run(['apply'], url, { isStaging: () => true, spec: x.spec })).toBe(2);
    expect(lines).toEqual([refused]);
    expect(await run(['apply'], url)).toBe(2);
    expect(lines).toEqual([refused]);
  });

  it('refuses a value that is not a URL', async () => {
    expect(await run(['plan'], 'not a url')).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_DATABASE_URL is not a database URL.']);
  });

  it.each([[[]], [['seed']], [['plan', 'extra']]])('prints the usage for %j', async (argv) => {
    expect(await run(argv, DATABASE_URL)).toBe(2);
    expect(lines).toEqual(['Usage: pnpm staging:details plan|apply']);
  });

  it('plans against a database the guard accepts, and writes nothing', async () => {
    const x = await build();
    const before = await snapshot(x);
    expect(await run(['plan'], DATABASE_URL, { isStaging: () => true, spec: x.spec })).toBe(0);
    expect(lines[0]).toMatch(/^Target: /);
    expect(lines.at(-1)).toBe('Dry run: nothing written. Run again with apply to write.');
    expect(lines.some((l) => l.startsWith('change '))).toBe(true);
    expect(lines.join('\n')).not.toContain(LANDMARK.addressEn);
    expect(await snapshot(x)).toEqual(before);
  });

  it('applies against a database the guard accepts', async () => {
    const x = await build();
    expect(await run(['apply'], DATABASE_URL, { isStaging: () => true, spec: x.spec })).toBe(0);
    expect(lines.at(-1)).toBe('Done.');
    const [br] = await owner`select name_en from app.branches where id = ${x.b.branchId}`;
    expect(br!['name_en']).toBe('Example Branch');
  });

  it('says another session holds the profile when a lock wait runs out, and succeeds once it is released', async () => {
    const x = await build();
    const before = await snapshot(x);
    const holder = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const holding = holder.begin(async (tx) => {
        await tx`select 1 from app.branch_profiles where branch_id = ${x.b.branchId} for update`;
        locked();
        await held;
      });
      await lockTaken;
      const deps = { isStaging: () => true, spec: x.spec, lockTimeoutMs: 500 };
      expect(await run(['apply'], DATABASE_URL, deps)).toBe(1);
      expect(lines.at(-1)).toBe(
        'Failed: 55P03 (another session holds a row this run needs, such as the branch profile or one of its photos). Nothing was written. Try again in a minute.',
      );
      expect(await snapshot(x)).toEqual(before);
      release();
      await holding;
      expect(await run(['apply'], DATABASE_URL, deps)).toBe(0);
      expect(lines.at(-1)).toBe('Done.');
    } finally {
      await holder.end({ timeout: 1 });
    }
  });

  it('refuses a login that is not the owner', async () => {
    const x = await build();
    expect(await run(['apply'], IMPORT_URL, { isStaging: () => true, spec: x.spec })).toBe(2);
    expect(lines.at(-1)).toBe('Refused: run as the database owner (postgres).');
  });

  it('refuses when the branch is not in the database', async () => {
    const spec = { ...STAGING, orgId: randomUUID(), branchId: randomUUID() };
    expect(await run(['apply'], DATABASE_URL, { isStaging: () => true, spec })).toBe(2);
    expect(lines.at(-1)).toBe('Refused: the pilot branch is not in this database.');
  });

  it('reports a database error with its code and says nothing was written', async () => {
    const x = await build();
    expect(await run(['apply'], 'postgresql://postgres:wrong@127.0.0.1:1/postgres', { isStaging: () => true, spec: x.spec })).toBe(1);
    expect(lines.at(-1)).toMatch(/^Failed: .*Nothing was written\.$/);
    expect(lines.at(-1)).not.toContain('database error');
  });

  it('shows the code of an error the database raised and not its message', async () => {
    const x = await build();
    // The branch's WhatsApp number must be E.164: the check constraint rejects this one and its message names the value.
    const spec = { ...x.spec, whatsapp: 'not-a-phone-number' };
    let message = '';
    try {
      await owner`update app.branches set whatsapp_phone_e164 = ${spec.whatsapp} where id = ${x.b.branchId}`;
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toBe('');
    expect(await run(['apply'], DATABASE_URL, { isStaging: () => true, spec })).toBe(1);
    expect(lines.at(-1)).toMatch(/^Failed: [0-9A-Z]{5} [(]database error, message not shown[)][.] Nothing was written[.]$/);
    expect(lines.join(' | ')).not.toContain(message);
    expect(lines.join(' | ')).not.toContain('not-a-phone-number');
    // and nothing was written
    const [br] = await owner`select name_en from app.branches where id = ${x.b.branchId}`;
    expect(br!['name_en']).toBe(x.real.nameEn);
  });

  it.each([
    ['user', 'postgresql://%zz@127.0.0.1:1/postgres'],
    ['database', 'postgresql://postgres@127.0.0.1:1/%zz'],
  ])('refuses a malformed percent-encoding in the %s as not a database URL, before connecting', async (_label, url) => {
    const x = await build();
    expect(await run(['apply'], url, { isStaging: () => true, spec: x.spec })).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_DATABASE_URL is not a database URL.']);
    expect(await run(['apply'], url)).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_DATABASE_URL is not a database URL.']);
  });
});
