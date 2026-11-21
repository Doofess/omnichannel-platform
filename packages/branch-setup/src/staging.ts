import type postgres from 'postgres';
import type { SetupSpec } from './spec.js';

/** One line of the report. Lines name fields and counts, never a value read from the database (D448: the old details are real). */
export type StagingStep = { kind: 'keep' | 'change' | 'attention'; what: string };

/**
 * Everything this command sets or clears, named as the public branch page names it (`app.public_branch_info()` and
 * `app.public_branches()`, plus the organization's name and the pin's verifier and time, which are not columns of the page
 * but are cleared with it). `leftovers` checks all of them before the transaction commits, and the DB test
 * "the public page returns only fields this command covers" compares this list with the functions' real output columns,
 * so a later migration that adds a public field fails there until it is added here and to `replaceWithMadeUp`.
 */
export const PUBLIC_FIELDS: readonly string[] = [
  'organization_name',
  'name_he',
  'name_en',
  'whatsapp_phone_e164',
  'address_he',
  'address_en',
  'latitude',
  'longitude',
  'google_place_id',
  'location_verified_by_staff_id',
  'location_verified_at',
  'customer_service_phone_e164',
  'background_media_id',
  'gallery',
  // what the page derives from the background photo
  'background_object_path',
  'background_content_type',
  'background_byte_size',
  'background_small_object_path',
];

/**
 * The names of the public fields in `found` that do not hold the made-up value, or are not empty where they must be.
 * A field missing from `found` counts as a leftover: the check never passes for a value it did not read.
 */
export function leftovers(found: Record<string, unknown>, spec: SetupSpec): string[] {
  const made: Record<string, string> = {
    organization_name: spec.orgName,
    name_he: spec.nameHe,
    name_en: spec.nameEn,
    whatsapp_phone_e164: spec.whatsapp,
    address_he: spec.addressHe,
    address_en: spec.addressEn,
  };
  return PUBLIC_FIELDS.filter((name) => {
    const value = found[name];
    if (name === 'gallery') return !(Array.isArray(value) && value.length === 0);
    return value !== (made[name] ?? null);
  });
}

/** How long `replaceWithMadeUp` waits for a row lock another session holds. */
export const STAGING_LOCK_TIMEOUT_MS = 10_000;

class DryRun extends Error {}

type Tx = postgres.TransactionSql;

/**
 * Replaces the pilot organization's and branch's public details with the made-up ones (D448, issue 132) and retires the
 * branch photos. One transaction as the database owner; with `apply: false` it rolls back, so the plan and the real run
 * are the same code. Opening hours and special dates are not touched. An UPDATE runs only for a group whose values
 * differ, so a second run changes nothing (not even a row's version). No audit row: this is operator maintenance of
 * made-up data on staging, and `app.audit_log` has no operator-only branch action.
 *
 * The row locks (the profile and its photos, in `plan` too) wait at most `lockTimeoutMs` (default `STAGING_LOCK_TIMEOUT_MS`)
 * for another session, then fail with SQLSTATE 55P03 and nothing is written. The limit is set inside the transaction, as
 * the member import does: the staging URL goes through Supabase's pooler, where a startup parameter may not pass.
 */
export async function replaceWithMadeUp(
  sql: postgres.Sql,
  spec: SetupSpec,
  opts: { apply: boolean; lockTimeoutMs?: number },
): Promise<StagingStep[]> {
  const lockTimeoutMs = opts.lockTimeoutMs ?? STAGING_LOCK_TIMEOUT_MS;
  // 0 would mean no limit at all; PostgreSQL takes at most 2147483647 ms.
  if (!Number.isInteger(lockTimeoutMs) || lockTimeoutMs < 1 || lockTimeoutMs > 2_147_483_647) {
    throw new Error('The lock timeout must be a whole number of milliseconds, from 1 to 2147483647');
  }
  const steps: StagingStep[] = [];
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`;
      const [who] = await tx<{ u: string }[]>`select session_user::text as u`;
      if (who?.u !== 'postgres') throw new Error('NOT_OWNER');
      const [branch] = await tx<{ name_he: string; name_en: string | null; whatsapp: string | null }[]>`
        select name_he, name_en, whatsapp_phone_e164 as whatsapp from app.branches
         where id = ${spec.branchId} and organization_id = ${spec.orgId}`;
      if (branch === undefined) throw new Error('NO_BRANCH');

      await organization(tx, spec, steps);
      await branchNames(tx, spec, branch, steps);
      const retire = await profile(tx, spec, steps);
      await verify(tx, spec, retire);
      await earlierValues(tx, spec, steps);
      await otherBranches(tx, spec, steps);
      if (!opts.apply) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return steps;
}

function group(steps: StagingStep[], what: string, changed: boolean): void {
  steps.push({ kind: changed ? 'change' : 'keep', what });
}

async function organization(tx: Tx, spec: SetupSpec, steps: StagingStep[]): Promise<void> {
  const [row] = await tx<{ name: string }[]>`select name from app.organizations where id = ${spec.orgId}`;
  const changed = row?.name !== spec.orgName;
  if (changed) await tx`update app.organizations set name = ${spec.orgName} where id = ${spec.orgId}`;
  group(steps, 'organization name', changed);
}

async function branchNames(
  tx: Tx,
  spec: SetupSpec,
  found: { name_he: string; name_en: string | null; whatsapp: string | null },
  steps: StagingStep[],
): Promise<void> {
  const changed = found.name_he !== spec.nameHe || found.name_en !== spec.nameEn || found.whatsapp !== spec.whatsapp;
  if (changed) {
    await tx`
      update app.branches set name_he = ${spec.nameHe}, name_en = ${spec.nameEn}, whatsapp_phone_e164 = ${spec.whatsapp}
       where id = ${spec.branchId} and organization_id = ${spec.orgId}`;
  }
  group(steps, 'branch names and WhatsApp number', changed);
}

type ProfileRow = {
  address_he: string;
  address_en: string;
  has_pin: boolean;
  has_place: boolean;
  has_phones: boolean;
  background: string | null;
  gallery: string[];
};

/**
 * The branch profile and photos. Order as the API's branch-profile routes (`apps/api/src/branch-info/save.ts`): lock the
 * media rows, unlink them from the profile, then retire them. Returns the media ids that were linked, for the check.
 *
 * The profile row is read `for update`, so a save through the API cannot link a new photo between this read and the
 * UPDATE (it would be unlinked without being retired or checked). The API's saves take the same lock first
 * (`profileRow(tx, actor, true)`, then `lockMedia`), as this run does, so the two serialize on the profile row: a save at
 * the same moment waits for this run and then answers a version conflict if the row changed, or this run waits for it.
 */
async function profile(tx: Tx, spec: SetupSpec, steps: StagingStep[]): Promise<string[]> {
  const [row] = await tx<ProfileRow[]>`
    select address_he, address_en,
           (latitude is not null or longitude is not null or location_verified_by_staff_id is not null
            or location_verified_at is not null) as has_pin,
           google_place_id is not null as has_place,
           (customer_service_phone_e164 is not null) as has_phones,
           background_media_id::text as background,
           gallery_media_ids::text[] as gallery
      from app.branch_profiles where organization_id = ${spec.orgId} and branch_id = ${spec.branchId}
       for update`;
  const what = 'branch profile (address, phones, map pin, place id, photo links)';
  if (row === undefined) {
    // No profile row: the branch has no public page, so there is nothing to replace or retire.
    group(steps, what, false);
    group(steps, 'branch photos (0 retired)', false);
    return [];
  }

  const linked = [...(row.background === null ? [] : [row.background]), ...row.gallery];
  const withSmall = linked.length === 0 ? [] : await smallVersionsOf(tx, linked);
  const media = [...linked, ...withSmall];
  if (media.length > 0) {
    // Same lock the API takes before it moves media rows (`lockMedia`).
    await tx`select 1 from app.media_objects where id = any(${tx.array(media)}::uuid[]) order by id for update`;
  }

  const changed =
    row.address_he !== spec.addressHe ||
    row.address_en !== spec.addressEn ||
    row.has_pin ||
    row.has_place ||
    row.has_phones ||
    row.background !== null ||
    row.gallery.length > 0;
  if (changed) {
    // The coordinates and who/when verified them are cleared in this one statement: the table requires them to be null together.
    await tx`
      update app.branch_profiles
         set address_he = ${spec.addressHe}, address_en = ${spec.addressEn},
             latitude = null, longitude = null, google_place_id = null,
             location_verified_by_staff_id = null, location_verified_at = null,
             customer_service_phone_e164 = null,
             background_media_id = null, gallery_media_ids = '{}'::uuid[]
       where organization_id = ${spec.orgId} and branch_id = ${spec.branchId}`;
  }
  group(steps, what, changed);

  let retired = 0;
  if (linked.length > 0) {
    // The statement of `retireMedia` in apps/api/src/media/uploads.ts: only rows still `attached`, and each row's small version.
    // The count is the linked photos retired (main rows); their small versions go by the same statement and are not counted.
    const done = await tx<{ id: string }[]>`
      update app.media_objects set state = 'retired', retired_at = now()
       where state = 'attached'
         and (id = any(${tx.array(linked)}::uuid[])
              or id in (select small_media_id from app.media_objects
                         where id = any(${tx.array(linked)}::uuid[]) and small_media_id is not null))
       returning id::text as id`;
    retired = done.filter((r) => linked.includes(r.id)).length;
  }
  group(steps, `branch photos (${retired} retired)`, retired > 0);
  return media;
}

async function smallVersionsOf(tx: Tx, ids: string[]): Promise<string[]> {
  const rows = await tx<{ id: string }[]>`
    select small_media_id::text as id from app.media_objects
     where id = any(${tx.array(ids)}::uuid[]) and small_media_id is not null`;
  return rows.map((r) => r.id);
}

/**
 * Reads back what the public page serves and every photo that was linked; anything that is not the made-up value or empty
 * throws, which rolls the whole run back. Error text names fields and counts only.
 */
async function verify(tx: Tx, spec: SetupSpec, media: string[]): Promise<void> {
  const [org] = await tx<{ name: string }[]>`select name from app.organizations where id = ${spec.orgId}`;
  const [br] = await tx<{ name_he: string; name_en: string | null; whatsapp: string | null }[]>`
    select name_he, name_en, whatsapp_phone_e164 as whatsapp from app.branches where id = ${spec.branchId}`;
  const [p] = await tx<Record<string, unknown>[]>`
    select address_he, address_en, latitude, longitude, google_place_id, location_verified_by_staff_id,
           location_verified_at, customer_service_phone_e164, background_media_id,
           gallery_media_ids::text[] as gallery
      from app.branch_profiles where organization_id = ${spec.orgId} and branch_id = ${spec.branchId}`;
  const [page] = await tx<Record<string, unknown>[]>`
    select background_object_path, background_content_type, background_byte_size, background_small_object_path
      from app.public_branch_info(${spec.branchId})`;
  // Without a profile row there is no public page: those fields cannot leak, so they are read as the made-up values.
  const none = {
    address_he: spec.addressHe,
    address_en: spec.addressEn,
    latitude: null,
    longitude: null,
    google_place_id: null,
    location_verified_by_staff_id: null,
    location_verified_at: null,
    customer_service_phone_e164: null,
    background_media_id: null,
    gallery: [],
  };
  const found: Record<string, unknown> = {
    organization_name: org?.name ?? null,
    name_he: br?.name_he ?? null,
    name_en: br?.name_en ?? null,
    whatsapp_phone_e164: br?.whatsapp ?? null,
    ...(p ?? none),
    background_object_path: page?.['background_object_path'] ?? null,
    background_content_type: page?.['background_content_type'] ?? null,
    background_byte_size: page?.['background_byte_size'] ?? null,
    background_small_object_path: page?.['background_small_object_path'] ?? null,
  };
  const names = leftovers(found, spec);
  if (names.length > 0) throw new Error(`VERIFY_FAILED ${names.join(',')}`);

  if (media.length > 0) {
    const rows = await tx<{ state: string }[]>`
      select state from app.media_objects where id = any(${tx.array(media)}::uuid[])`;
    // What the page can serve is a row still `attached`: a small version can sit in another state than its main row and the
    // retire statement only touches `attached` rows, so a `pending` small version is not a leftover.
    const open = rows.filter((r) => r.state === 'attached').length;
    if (open > 0) throw new Error(`VERIFY_FAILED photos not retired: ${open} of ${media.length}`);
  }
}

/**
 * Reports, never changes, every other active branch of a non-demo organization: it is public too (ids only, no names).
 * A branch of the pilot organization itself is told apart: its page shows the organization's name, which this command sets
 * (in `plan` too the line must stay true, so it names what the command sets, not what has already changed), while the
 * branch's own details are untouched.
 */
async function otherBranches(tx: Tx, spec: SetupSpec, steps: StagingStep[]): Promise<void> {
  const rows = await tx<{ branch_id: string; organization_id: string }[]>`
    select b.id::text as branch_id, b.organization_id::text as organization_id
      from app.branches b join app.organizations o on o.id = b.organization_id
     where b.status = 'active' and not o.is_demo and b.id <> ${spec.branchId}
       -- app.public_branches() lists only branches that have a profile row
       and exists (select 1 from app.branch_profiles p where p.organization_id = b.organization_id and p.branch_id = b.id)
     order by b.organization_id, b.id`;
  for (const r of rows) {
    const what =
      r.organization_id === spec.orgId
        ? `other active branch ${r.branch_id} of the pilot organization ${r.organization_id} is public: its page shows the organization's name, which this command sets to the made-up one, and its own details are not changed`
        : `other active branch ${r.branch_id} of organization ${r.organization_id} is public and was not changed`;
    steps.push({ kind: 'attention', what });
  }
}

/**
 * Reports, never changes, the rows that still hold the earlier details: the audit rows of the profile's saves (their before and
 * after hold addresses, phones and the pin) and the saved responses of those saves (the frozen page, kept for replay until it
 * expires). Neither is public. Counts only: the operator decides whether to clear them.
 */
async function earlierValues(tx: Tx, spec: SetupSpec, steps: StagingStep[]): Promise<void> {
  const [row] = await tx<{ audits: number; responses: number }[]>`
    select (select count(*)::int from app.audit_log a
             where a.organization_id = ${spec.orgId} and a.branch_id = ${spec.branchId}
               and a.subject_kind = 'branch_profile' and starts_with(a.action, 'branch_info.')) as audits,
           (select count(*)::int from app.api_operations o
             where o.organization_id = ${spec.orgId} and o.branch_id = ${spec.branchId}
               and starts_with(o.operation_kind, 'branch_info.') and o.result_reference is not null) as responses`;
  const audits = row?.audits ?? 0;
  const responses = row?.responses ?? 0;
  if (audits + responses === 0) return;
  steps.push({
    kind: 'attention',
    what: `${audits} audit rows and ${responses} saved responses of the branch profile hold earlier values; they are not public and were not changed`,
  });
}
