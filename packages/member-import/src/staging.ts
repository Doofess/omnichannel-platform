import { nameIn } from '@omni/api-contract';
import type postgres from 'postgres';
import type { OperatorContext } from './db.js';
import type { DigestInput } from './digest.js';
import { ImportCliError } from './output.js';
import type { Gender } from '@omni/api-contract';
import type { IncludedMember, IncludedPackage, PackageKind, PriceEntry, StaffMappings, Validation } from './validate.js';

type Tx = postgres.TransactionSql;

// postgres.js sends a plain array without a type, so every array goes through `tx.array` with an element type, and
// the SQL casts it back where the column wants another type (a null element is allowed).
const TEXT = 25;
const INT4 = 23;
const text = (tx: Tx, values: readonly (string | null)[]) => tx.array([...values], TEXT);
const int4 = (tx: Tx, values: readonly (number | null)[]) => tx.array([...values], INT4);
const asText = (v: number | boolean | null): string | null => (v === null ? null : String(v));

function scoped(ctx: OperatorContext): { orgId: string; branchId: string } {
  if (ctx.orgId === null || ctx.branchId === null) throw new Error('an organization and a branch are required');
  return { orgId: ctx.orgId, branchId: ctx.branchId };
}

/**
 * Creates the batch (`uploaded`, source `legacy`, the file's template version, no mappings yet) and one skeleton row per file row: the
 * row number and `pending`, nothing else. Excluded people's details never reach the database (plan item 3).
 */
export async function stageBatch(
  tx: Tx,
  ctx: OperatorContext,
  a: { checksum: Buffer; cutover: string; templateVersion: number; memberRows: number[]; packageRows: number[] },
): Promise<string> {
  const { orgId, branchId } = scoped(ctx);
  const [batch] = await tx<{ id: string }[]>`
    insert into app.import_batches
      (organization_id, branch_id, source_system, source_checksum, source_cutover_at, template_version,
       trainer_mappings, state, row_count, valid_count, error_count, actor_role, actor_operator_id)
    values
      (${orgId}, ${branchId}, 'legacy', ${a.checksum},
       (${a.cutover}::date::timestamp AT TIME ZONE 'Asia/Jerusalem'), ${a.templateVersion},
       '{}'::jsonb, 'uploaded', ${a.memberRows.length}, 0, 0, 'operator', ${ctx.operatorId}::uuid)
    returning id`;
  const id = batch!.id;
  await tx`
    insert into app.import_rows (organization_id, branch_id, batch_id, row_number, state)
    select ${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, n, 'pending'
      from unnest(${int4(tx, a.memberRows)}::int[]) as n`;
  await tx`
    insert into app.import_package_rows (organization_id, branch_id, batch_id, row_number, state)
    select ${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, n, 'pending'
      from unnest(${int4(tx, a.packageRows)}::int[]) as n`;
  return id;
}

export interface BatchMeta {
  id: string;
  state: string;
  checksumHex: string;
  /** YYYY-MM-DD in Asia/Jerusalem. */
  cutover: string;
  templateVersion: number;
  approvedDigestHex: string | null;
  validatedDigestHex: string | null;
  approvedAt: string | null;
  version: number;
}

/** Locks the batch row (`FOR UPDATE`). RLS scopes it to the context's branch, so another branch's batch is NOT_FOUND. */
export async function lockBatch(tx: Tx, batchId: string): Promise<BatchMeta> {
  const [r] = await tx<
    {
      id: string;
      state: string;
      checksum: string;
      cutover: string;
      template_version: number;
      approved: string | null;
      validated: string | null;
      approved_at: Date | null;
      version: string;
    }[]
  >`
    select id, state, encode(source_checksum, 'hex') as checksum,
           to_char(source_cutover_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') as cutover,
           template_version, encode(approved_digest, 'hex') as approved,
           encode(validated_digest, 'hex') as validated, approved_at, version
      from app.import_batches
     where id = ${batchId}
       for update`;
  if (r === undefined) throw new ImportCliError('NOT_FOUND');
  return {
    id: r.id,
    state: r.state,
    checksumHex: r.checksum,
    cutover: r.cutover,
    templateVersion: r.template_version,
    approvedDigestHex: r.approved,
    validatedDigestHex: r.validated,
    approvedAt: r.approved_at === null ? null : r.approved_at.toISOString(),
    version: Number(r.version),
  };
}

/**
 * One UPDATE: `guard_import_batch` accepts an un-approval only when the approval columns and the validated digest are
 * cleared together and the state goes back to `uploaded`. It must run before any row write, because the rows of an
 * approved batch are frozen.
 */
export async function withdrawApproval(tx: Tx, batchId: string): Promise<void> {
  await tx`
    update app.import_batches
       set state = 'uploaded', validated_digest = null, approved_digest = null,
           approved_by_staff_id = null, approved_at = null
     where id = ${batchId}`;
}

interface MemberOut {
  rowNumber: number;
  state: 'valid' | 'error';
  issues: string;
  key: string | null;
  name: string | null;
  nameHe: string | null;
  nameEn: string | null;
  firstNameHe: string | null;
  lastNameHe: string | null;
  firstNameEn: string | null;
  lastNameEn: string | null;
  gender: Gender | null;
  birthDate: string | null;
  email: string | null;
  phone: string | null;
  active: boolean | null;
  membershipExpiresOn: string | null;
  trainerKey: string | null;
  trainerStaffId: string | null;
  consultantKey: string | null;
  consultantStaffId: string | null;
  partnerKey: string | null;
}

interface PackageOut {
  rowNumber: number;
  state: 'valid' | 'error';
  issues: string;
  memberRow: number | null;
  partnerRow: number | null;
  kind: PackageKind | null;
  size: number | null;
  level: number | null;
  soldOn: string | null;
  expiresOn: string | null;
  remaining: number | null;
  partnerRemaining: number | null;
  listPriceMinor: number | null;
  pricePerWorkoutMinor: number | null;
}

const NO_ISSUES = '[]';
const issuesJson = (issues: readonly { field: string; code: string }[]): string =>
  JSON.stringify(issues.map((i) => ({ field: i.field, code: i.code })));

function memberOut(m: IncludedMember): MemberOut {
  return {
    rowNumber: m.rowNumber,
    state: 'valid',
    issues: NO_ISSUES,
    key: m.clientId,
    name: nameIn(m.nameHe, m.nameEn, 'he'),
    nameHe: m.nameHe,
    nameEn: m.nameEn,
    firstNameHe: m.firstNameHe,
    lastNameHe: m.lastNameHe,
    firstNameEn: m.firstNameEn,
    lastNameEn: m.lastNameEn,
    gender: m.gender,
    birthDate: m.birthDate,
    email: m.email,
    phone: m.phone,
    active: m.active,
    membershipExpiresOn: m.membershipExpiresOn,
    trainerKey: m.trainerNo,
    trainerStaffId: m.trainerStaffId,
    consultantKey: m.consultantNo,
    consultantStaffId: m.consultantStaffId,
    partnerKey: m.partnerClientId,
  };
}

function excludedMember(rowNumber: number, issues: string): MemberOut {
  return {
    rowNumber,
    state: 'error',
    issues,
    key: null,
    name: null,
    nameHe: null,
    nameEn: null,
    firstNameHe: null,
    lastNameHe: null,
    firstNameEn: null,
    lastNameEn: null,
    gender: null,
    birthDate: null,
    email: null,
    phone: null,
    active: null,
    membershipExpiresOn: null,
    trainerKey: null,
    trainerStaffId: null,
    consultantKey: null,
    consultantStaffId: null,
    partnerKey: null,
  };
}

function packageOut(p: IncludedPackage, rowOf: Map<string, number>): PackageOut {
  const memberRow = rowOf.get(p.clientId);
  const partnerRow = p.partnerClientId === null ? null : (rowOf.get(p.partnerClientId) ?? null);
  if (memberRow === undefined) throw new Error('an included package has no included member');
  return {
    rowNumber: p.rowNumber,
    state: 'valid',
    issues: NO_ISSUES,
    memberRow,
    partnerRow,
    kind: p.kind,
    size: p.size,
    level: p.level,
    soldOn: p.soldOn,
    expiresOn: p.expiresOn,
    remaining: p.remaining,
    partnerRemaining: p.partnerRemaining,
    listPriceMinor: p.listPriceMinor,
    pricePerWorkoutMinor: p.pricePerWorkoutMinor,
  };
}

function excludedPackage(rowNumber: number, issues: string): PackageOut {
  return {
    rowNumber,
    state: 'error',
    issues,
    memberRow: null,
    partnerRow: null,
    kind: null,
    size: null,
    level: null,
    soldOn: null,
    expiresOn: null,
    remaining: null,
    partnerRemaining: null,
    listPriceMinor: null,
    pricePerWorkoutMinor: null,
  };
}

/**
 * Writes the validation over the skeleton rows, set-based (one UPDATE per table). Included rows get every value and
 * `valid`; excluded rows get `error`, their issues and NULL data. `import_rows.remaining_workouts` stays NULL: the
 * package rows carry the counts (plan item 24). The batch gets its mappings, price snapshot and member counts.
 */
export async function writeValidation(tx: Tx, ctx: OperatorContext, batchId: string, v: Validation): Promise<void> {
  scoped(ctx);
  const members: MemberOut[] = [
    ...v.members.map(memberOut),
    ...v.excluded.filter((e) => e.sheet === 'members').map((e) => excludedMember(e.rowNumber, issuesJson(e.issues))),
  ];
  const rowOf = new Map(v.members.map((m) => [m.clientId, m.rowNumber]));
  const packages: PackageOut[] = [
    ...v.packages.map((p) => packageOut(p, rowOf)),
    ...v.excluded.filter((e) => e.sheet === 'packages').map((e) => excludedPackage(e.rowNumber, issuesJson(e.issues))),
  ];

  const mrows = await tx`
    update app.import_rows r
       set state = x.state, issues = x.issues::jsonb, external_member_key = x.key, display_name = x.name,
           name_he = x.name_he, name_en = x.name_en,
           first_name_he = x.fh, last_name_he = x.lh, first_name_en = x.fe, last_name_en = x.le,
           gender = x.gender, birth_date = x.birth_date::date, email = x.email,
           phone_e164 = x.phone, active = x.active::boolean, membership_expires_on = x.mexp::date,
           trainer_external_key = x.tkey, mapped_trainer_staff_id = x.tstaff::uuid,
           consultant_external_key = x.ckey, mapped_consultant_staff_id = x.cstaff::uuid,
           partner_external_key = x.pkey
      from unnest(
             ${int4(tx, members.map((m) => m.rowNumber))}::int[],
             ${text(tx, members.map((m) => m.state))}::text[],
             ${text(tx, members.map((m) => m.issues))}::text[],
             ${text(tx, members.map((m) => m.key))}::text[],
             ${text(tx, members.map((m) => m.name))}::text[],
             ${text(tx, members.map((m) => m.nameHe))}::text[],
             ${text(tx, members.map((m) => m.nameEn))}::text[],
             ${text(tx, members.map((m) => m.firstNameHe))}::text[],
             ${text(tx, members.map((m) => m.lastNameHe))}::text[],
             ${text(tx, members.map((m) => m.firstNameEn))}::text[],
             ${text(tx, members.map((m) => m.lastNameEn))}::text[],
             ${text(tx, members.map((m) => m.gender))}::text[],
             ${text(tx, members.map((m) => m.birthDate))}::text[],
             ${text(tx, members.map((m) => m.email))}::text[],
             ${text(tx, members.map((m) => m.phone))}::text[],
             ${text(tx, members.map((m) => asText(m.active)))}::text[],
             ${text(tx, members.map((m) => m.membershipExpiresOn))}::text[],
             ${text(tx, members.map((m) => m.trainerKey))}::text[],
             ${text(tx, members.map((m) => m.trainerStaffId))}::text[],
             ${text(tx, members.map((m) => m.consultantKey))}::text[],
             ${text(tx, members.map((m) => m.consultantStaffId))}::text[],
             ${text(tx, members.map((m) => m.partnerKey))}::text[])
           as x (rn, state, issues, key, name, name_he, name_en, fh, lh, fe, le, gender, birth_date, email, phone, active, mexp,
                 tkey, tstaff, ckey, cstaff, pkey)
     where r.batch_id = ${batchId}::uuid and r.row_number = x.rn`;
  if (mrows.count !== members.length) throw new Error('the staged member rows do not match the file');

  const prows = await tx`
    update app.import_package_rows p
       set state = x.state, issues = x.issues::jsonb,
           import_row_id = (select r.id from app.import_rows r
                             where r.batch_id = p.batch_id and r.row_number = x.member_row),
           partner_import_row_id = (select r.id from app.import_rows r
                                     where r.batch_id = p.batch_id and r.row_number = x.partner_row),
           kind = x.kind, size = x.size::smallint, level = x.level::smallint, sold_on = x.sold_on::date,
           expires_on = x.expires_on::date, remaining = x.remaining::int, partner_remaining = x.partner_remaining::int,
           list_price_minor = x.list_price::bigint, price_per_workout_minor = x.per_workout::int
      from unnest(
             ${int4(tx, packages.map((p) => p.rowNumber))}::int[],
             ${text(tx, packages.map((p) => p.state))}::text[],
             ${text(tx, packages.map((p) => p.issues))}::text[],
             ${int4(tx, packages.map((p) => p.memberRow))}::int[],
             ${int4(tx, packages.map((p) => p.partnerRow))}::int[],
             ${text(tx, packages.map((p) => p.kind))}::text[],
             ${text(tx, packages.map((p) => asText(p.size)))}::text[],
             ${text(tx, packages.map((p) => asText(p.level)))}::text[],
             ${text(tx, packages.map((p) => p.soldOn))}::text[],
             ${text(tx, packages.map((p) => p.expiresOn))}::text[],
             ${text(tx, packages.map((p) => asText(p.remaining)))}::text[],
             ${text(tx, packages.map((p) => asText(p.partnerRemaining)))}::text[],
             ${text(tx, packages.map((p) => asText(p.listPriceMinor)))}::text[],
             ${text(tx, packages.map((p) => asText(p.pricePerWorkoutMinor)))}::text[])
           as x (rn, state, issues, member_row, partner_row, kind, size, level, sold_on, expires_on, remaining,
                 partner_remaining, list_price, per_workout)
     where p.batch_id = ${batchId}::uuid and p.row_number = x.rn`;
  if (prows.count !== packages.length) throw new Error('the staged package rows do not match the file');

  // The mapping and snapshot shapes are what import_mappings_ok and import_recheck read.
  const mappings = { trainer: v.staffMappings.trainer, consultant: v.staffMappings.consultant };
  const snapshot = v.priceSnapshot.map((p) => ({
    id: p.id,
    kind: p.kind,
    size: p.size,
    level: p.level,
    price_minor: p.priceMinor,
  }));
  await tx`
    update app.import_batches
       set trainer_mappings = ${tx.json(mappings)}, price_snapshot = ${tx.json(snapshot)},
           valid_count = ${v.members.length}, error_count = ${members.length - v.members.length}
     where id = ${batchId}`;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function rekey(source: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof source !== 'object' || source === null) return out;
  for (const [serial, staffId] of Object.entries(source).sort(([a], [b]) => byText(a, b))) {
    if (typeof staffId !== 'string') throw new Error('a staff mapping is not a uuid');
    out[serial] = staffId;
  }
  return out;
}

const codesOf = (issues: unknown): string[] =>
  (Array.isArray(issues) ? (issues as { field: string; code: string }[]) : [])
    .map((i) => `${i.field}:${i.code}`)
    .sort(byText);

/**
 * The one staging-to-domain mapper (plan item 20): validate hashes what it just wrote, and apply hashes what it reads
 * back, through this function. Every value comes out of SQL as text or a plain integer, so none depends on how the
 * driver decodes a date, a bigint or a uuid: dates through `to_char`, the cutover in Asia/Jerusalem, money as `::int`,
 * uuids as `::text`, the checksum as hex, and codes as sorted `field:code` strings.
 */
export async function loadDigestInput(tx: Tx, batchId: string): Promise<DigestInput> {
  const [b] = await tx<
    { template_version: number; checksum: string; cutover: string; mappings: unknown; snapshot: unknown }[]
  >`
    select template_version, encode(source_checksum, 'hex') as checksum,
           to_char(source_cutover_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') as cutover,
           trainer_mappings as mappings, price_snapshot as snapshot
      from app.import_batches where id = ${batchId}`;
  if (b === undefined) throw new ImportCliError('NOT_FOUND');
  const mappings = (b.mappings ?? {}) as { trainer?: unknown; consultant?: unknown };
  const staffMappings: StaffMappings = { trainer: rekey(mappings.trainer), consultant: rekey(mappings.consultant) };

  const priceSnapshot: PriceEntry[] = (
    (Array.isArray(b.snapshot) ? b.snapshot : []) as {
      id: string;
      kind: PriceEntry['kind'];
      size: number;
      level: number;
      price_minor: number;
    }[]
  ).map((p) => ({ id: p.id, kind: p.kind, size: Number(p.size), level: Number(p.level), priceMinor: Number(p.price_minor) }));

  const memberRows = await tx<
    {
      row_number: number;
      key: string;
      name_he: string | null;
      name_en: string | null;
      first_name_he: string | null;
      last_name_he: string | null;
      first_name_en: string | null;
      last_name_en: string | null;
      gender: Gender | null;
      birth_date: string | null;
      email: string | null;
      phone: string;
      active: boolean;
      mexp: string | null;
      tkey: string | null;
      tstaff: string | null;
      ckey: string | null;
      cstaff: string | null;
      pkey: string | null;
    }[]
  >`
    select row_number, external_member_key as key, name_he, name_en,
           first_name_he, last_name_he, first_name_en, last_name_en, gender,
           to_char(birth_date, 'YYYY-MM-DD') as birth_date, email, phone_e164 as phone, active,
           to_char(membership_expires_on, 'YYYY-MM-DD') as mexp, trainer_external_key as tkey,
           mapped_trainer_staff_id::text as tstaff, consultant_external_key as ckey,
           mapped_consultant_staff_id::text as cstaff, partner_external_key as pkey
      from app.import_rows
     where batch_id = ${batchId} and state in ('valid', 'applied')
     order by row_number`;
  const members: IncludedMember[] = memberRows.map((r) => ({
    rowNumber: r.row_number,
    clientId: r.key,
    nameHe: r.name_he,
    nameEn: r.name_en,
    firstNameHe: r.first_name_he,
    lastNameHe: r.last_name_he,
    firstNameEn: r.first_name_en,
    lastNameEn: r.last_name_en,
    gender: r.gender,
    birthDate: r.birth_date,
    email: r.email,
    phone: r.phone,
    active: r.active,
    membershipExpiresOn: r.mexp,
    trainerNo: r.tkey,
    trainerStaffId: r.tstaff,
    consultantNo: r.ckey,
    consultantStaffId: r.cstaff,
    partnerClientId: r.pkey,
  }));

  const packageRows = await tx<
    {
      row_number: number;
      client_id: string;
      partner_client_id: string | null;
      kind: PackageKind;
      size: number;
      level: number | null;
      sold_on: string;
      expires_on: string | null;
      remaining: number;
      partner_remaining: number | null;
      list_price: number | null;
      per_workout: number | null;
    }[]
  >`
    select p.row_number, m.external_member_key as client_id, pm.external_member_key as partner_client_id, p.kind,
           p.size::int as size, p.level::int as level, to_char(p.sold_on, 'YYYY-MM-DD') as sold_on,
           to_char(p.expires_on, 'YYYY-MM-DD') as expires_on, p.remaining, p.partner_remaining,
           p.list_price_minor::int as list_price, p.price_per_workout_minor::int as per_workout
      from app.import_package_rows p
      join app.import_rows m on m.id = p.import_row_id
      left join app.import_rows pm on pm.id = p.partner_import_row_id
     where p.batch_id = ${batchId} and p.state in ('valid', 'applied')
     order by p.row_number`;
  const packages: Omit<IncludedPackage, 'priceId'>[] = packageRows.map((r) => ({
    rowNumber: r.row_number,
    clientId: r.client_id,
    partnerClientId: r.partner_client_id,
    kind: r.kind,
    size: r.size,
    level: r.level,
    soldOn: r.sold_on,
    expiresOn: r.expires_on,
    remaining: r.remaining,
    partnerRemaining: r.partner_remaining,
    listPriceMinor: r.list_price,
    pricePerWorkoutMinor: r.per_workout,
  }));

  const excludedMembers = await tx<{ row_number: number; issues: unknown }[]>`
    select row_number, issues from app.import_rows where batch_id = ${batchId} and state = 'error'`;
  const excludedPackages = await tx<{ row_number: number; issues: unknown }[]>`
    select row_number, issues from app.import_package_rows where batch_id = ${batchId} and state = 'error'`;

  return {
    templateVersion: b.template_version,
    sourceChecksum: b.checksum,
    cutover: b.cutover,
    staffMappings,
    priceSnapshot,
    members,
    packages,
    excluded: [
      ...excludedMembers.map((r) => ({ sheet: 'members' as const, rowNumber: r.row_number, codes: codesOf(r.issues) })),
      ...excludedPackages.map((r) => ({ sheet: 'packages' as const, rowNumber: r.row_number, codes: codesOf(r.issues) })),
    ],
  };
}

/** Marks the batch validated with the digest of what is now in staging. */
export async function markValidated(tx: Tx, batchId: string, digest: Buffer): Promise<void> {
  await tx`
    update app.import_batches set state = 'validated', validated_digest = ${digest} where id = ${batchId}`;
}

export interface BatchStatus {
  id: string;
  state: string;
  members: { valid: number; error: number; pending: number };
  packages: { valid: number; error: number; pending: number };
  approved: boolean;
}

/** Counts only: a rebuilt `applied` row counts as valid. */
export async function batchStatus(tx: Tx, batchId: string): Promise<BatchStatus> {
  const [b] = await tx<{ id: string; state: string; approved: boolean }[]>`
    select id, state, approved_digest is not null as approved from app.import_batches where id = ${batchId}`;
  if (b === undefined) throw new ImportCliError('NOT_FOUND');
  const counts = async (table: 'members' | 'packages') => {
    const [c] =
      table === 'members'
        ? await tx<{ valid: number; error: number; pending: number }[]>`
            select count(*) filter (where state in ('valid', 'applied'))::int as valid,
                   count(*) filter (where state = 'error')::int as error,
                   count(*) filter (where state = 'pending')::int as pending
              from app.import_rows where batch_id = ${batchId}`
        : await tx<{ valid: number; error: number; pending: number }[]>`
            select count(*) filter (where state in ('valid', 'applied'))::int as valid,
                   count(*) filter (where state = 'error')::int as error,
                   count(*) filter (where state = 'pending')::int as pending
              from app.import_package_rows where batch_id = ${batchId}`;
    return { valid: c?.valid ?? 0, error: c?.error ?? 0, pending: c?.pending ?? 0 };
  };
  return { id: b.id, state: b.state, members: await counts('members'), packages: await counts('packages'), approved: b.approved };
}
