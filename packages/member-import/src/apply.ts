import { randomUUID } from 'node:crypto';
import type { Gender } from '@omni/api-contract';
import postgres from 'postgres';
import { withOperator, type OperatorContext } from './db.js';
import { computeDigest, type DigestInput } from './digest.js';
import { ImportCliError } from './output.js';
import { loadDigestInput, lockBatch } from './staging.js';

type Tx = postgres.TransactionSql;

export interface ApplySummary {
  batchId: string;
  alreadyApplied: boolean;
  members: number;
  packages: number;
  excluded: number;
}

/**
 * The unique keys a concurrent registration can win against the apply. A 23505 on one of them is a collision the
 * checks could not see yet (a client number or phone committed after the collision read), not a raw database error.
 */
export const COLLISION_CONSTRAINTS = [
  'customer_numbers_org_number_key',
  'member_records_org_branch_phone_key',
  'phone_registry_org_branch_phone_key',
  'import_source_links_source_key',
] as const;

// postgres.js sends a plain array without a type, so arrays go through `tx.array` with an element type and the SQL
// casts them back (a null element is allowed). uuids, dates and booleans travel as text.
const TEXT = 25;
const INT4 = 23;
const text = (tx: Tx, values: readonly (string | null)[]) => tx.array([...values], TEXT);
const int4 = (tx: Tx, values: readonly number[]) => tx.array([...values], INT4);
const bool = (v: boolean): string => (v ? 'true' : 'false');

interface MemberPlan {
  rowNumber: number;
  customerId: string;
  memberId: string;
  registryId: string;
  clientId: string;
  nameHe: string | null;
  nameEn: string | null;
  firstNameHe: string | null;
  lastNameHe: string | null;
  firstNameEn: string | null;
  lastNameEn: string | null;
  gender: Gender | null;
  birthDate: string | null;
  email: string | null;
  phone: string;
  active: boolean;
  membershipExpiresOn: string | null;
  trainerStaffId: string | null;
  consultantStaffId: string | null;
  history: 'has_purchase' | 'unknown';
  coupleId: string | null;
}

interface CouplePlan {
  id: string;
  memberA: string;
  memberB: string;
}

interface SalePlan {
  id: string;
  kind: 'personal' | 'couples';
  size: number;
  level: number;
  priceMinor: number;
  soldOn: string;
  memberId: string;
  coupleId: string | null;
  memberRow: number;
}

interface PackagePlan {
  id: string;
  memberId: string;
  memberRow: number;
  count: number;
  used: number;
  expiresOn: string | null;
  soldOn: string;
  kind: 'personal' | 'couples' | 'counselling';
  saleId: string | null;
  couplePurchaseId: string | null;
  pricePerWorkoutMinor: number | null;
}

interface PackageRowPlan {
  rowNumber: number;
  saleId: string | null;
  packageId: string;
  partnerPackageId: string | null;
}

interface Plan {
  members: MemberPlan[];
  couples: CouplePlan[];
  sales: SalePlan[];
  packages: PackagePlan[];
  packageRows: PackageRowPlan[];
}

/**
 * Turns the staging read-back into the rows to write. Ids are made here, so no INSERT needs RETURNING. Nothing but the
 * digest input is read: the apply writes exactly what the manager approved.
 */
function planOf(input: DigestInput): Plan {
  const members: MemberPlan[] = input.members.map((m) => ({
    rowNumber: m.rowNumber,
    customerId: randomUUID(),
    memberId: randomUUID(),
    registryId: randomUUID(),
    clientId: m.clientId,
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
    trainerStaffId: m.trainerStaffId,
    consultantStaffId: m.consultantStaffId,
    history: 'unknown',
    coupleId: null,
  }));
  const byClient = new Map(members.map((m) => [m.clientId, m]));

  // One couple per mutual partner pair (validation leaves only mutual pairs between included members).
  const couples = new Map<string, CouplePlan>();
  const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const m of input.members) {
    if (m.partnerClientId === null) continue;
    const own = byClient.get(m.clientId);
    const partner = byClient.get(m.partnerClientId);
    if (own === undefined || partner === undefined) throw new Error('an included member has no included partner');
    const key = pairKey(own.memberId, partner.memberId);
    if (couples.has(key)) continue;
    const [memberA, memberB] = own.memberId < partner.memberId ? [own.memberId, partner.memberId] : [partner.memberId, own.memberId];
    const couple = { id: randomUUID(), memberA, memberB };
    couples.set(key, couple);
    own.coupleId = couple.id;
    partner.coupleId = couple.id;
  }

  const sales: SalePlan[] = [];
  const packages: PackagePlan[] = [];
  const packageRows: PackageRowPlan[] = [];
  for (const p of input.packages) {
    const owner = byClient.get(p.clientId);
    if (owner === undefined) throw new Error('an included package has no included member');
    const used = p.size - p.remaining;
    if (p.kind === 'counselling') {
      const id = randomUUID();
      packages.push({
        id,
        memberId: owner.memberId,
        memberRow: owner.rowNumber,
        count: p.size,
        used,
        expiresOn: p.expiresOn,
        soldOn: p.soldOn,
        kind: 'counselling',
        saleId: null,
        couplePurchaseId: null,
        pricePerWorkoutMinor: p.pricePerWorkoutMinor,
      });
      packageRows.push({ rowNumber: p.rowNumber, saleId: null, packageId: id, partnerPackageId: null });
      continue;
    }
    if (p.level === null || p.listPriceMinor === null) throw new Error('an included personal or couples package has no price');
    const saleId = randomUUID();
    const base = { count: p.size, expiresOn: p.expiresOn, soldOn: p.soldOn, saleId, pricePerWorkoutMinor: null };
    owner.history = 'has_purchase';
    if (p.kind === 'personal') {
      sales.push({
        id: saleId,
        kind: 'personal',
        size: p.size,
        level: p.level,
        priceMinor: p.listPriceMinor,
        soldOn: p.soldOn,
        memberId: owner.memberId,
        coupleId: null,
        memberRow: owner.rowNumber,
      });
      const id = randomUUID();
      packages.push({ ...base, id, memberId: owner.memberId, memberRow: owner.rowNumber, used, kind: 'personal', couplePurchaseId: null });
      packageRows.push({ rowNumber: p.rowNumber, saleId, packageId: id, partnerPackageId: null });
      continue;
    }
    const partner = p.partnerClientId === null ? undefined : byClient.get(p.partnerClientId);
    if (partner === undefined || p.partnerRemaining === null) throw new Error('an included couples package has no partner');
    const couple = couples.get(pairKey(owner.memberId, partner.memberId));
    if (couple === undefined) throw new Error('an included couples package has no couple');
    partner.history = 'has_purchase';
    sales.push({
      id: saleId,
      kind: 'couples',
      size: p.size,
      level: p.level,
      priceMinor: p.listPriceMinor,
      soldOn: p.soldOn,
      memberId: owner.memberId,
      coupleId: couple.id,
      memberRow: owner.rowNumber,
    });
    const purchase = randomUUID();
    const ownerPackage = randomUUID();
    const partnerPackage = randomUUID();
    packages.push(
      { ...base, id: ownerPackage, memberId: owner.memberId, memberRow: owner.rowNumber, used, kind: 'couples', couplePurchaseId: purchase },
      {
        ...base,
        id: partnerPackage,
        memberId: partner.memberId,
        memberRow: partner.rowNumber,
        used: p.size - p.partnerRemaining,
        kind: 'couples',
        couplePurchaseId: purchase,
      },
    );
    packageRows.push({ rowNumber: p.rowNumber, saleId, packageId: ownerPackage, partnerPackageId: partnerPackage });
  }
  return { members, couples: [...couples.values()], sales, packages, packageRows };
}

/** Every set-based write must touch exactly the rows planned: a join that lost a row would otherwise pass silently. */
function expectRows(result: { count: number }, expected: number): void {
  if (result.count !== expected) throw new Error('the apply wrote an unexpected number of rows');
}

async function summaryOf(tx: Tx, batchId: string, alreadyApplied: boolean): Promise<ApplySummary> {
  const [c] = await tx<{ members: number; packages: number; excluded: number }[]>`
    select (select count(*) from app.import_rows where batch_id = ${batchId} and state = 'applied')::int as members,
           (select count(*) from app.import_package_rows where batch_id = ${batchId} and state = 'applied')::int as packages,
           (select count(*) from app.import_rows where batch_id = ${batchId} and state = 'error')::int as excluded`;
  return { batchId, alreadyApplied, members: c?.members ?? 0, packages: c?.packages ?? 0, excluded: c?.excluded ?? 0 };
}

/**
 * Applies an approved batch in one transaction: every row of the batch, or nothing. The order follows spec section 5
 * and `.claude/rules/migrations.md`: the batch lock, the digest checks, the per-phone advisory locks in ascending
 * order, the collision read, the staff and price recheck (row locks), then the writes. A lock held by other work
 * fails the apply after `lockTimeoutMs`; a re-run is safe.
 */
export async function applyBatch(
  sql: postgres.Sql,
  ctx: Omit<OperatorContext, 'importBatchId'>,
  batchId: string,
  digestHex: string,
  opts: { lockTimeoutMs?: number } = {},
): Promise<ApplySummary> {
  const lockTimeoutMs = opts.lockTimeoutMs ?? 5000;
  try {
    return await withOperator(sql, { ...ctx, importBatchId: batchId }, (tx) =>
      applyInTransaction(tx, ctx, batchId, digestHex, lockTimeoutMs),
    );
  } catch (err) {
    if (
      err instanceof postgres.PostgresError &&
      err.code === '23505' &&
      (COLLISION_CONSTRAINTS as readonly string[]).includes(err.constraint_name ?? '')
    ) {
      throw new ImportCliError('IMPORT_COLLISION');
    }
    throw err;
  }
}

async function applyInTransaction(
  tx: Tx,
  ctx: Omit<OperatorContext, 'importBatchId'>,
  batchId: string,
  digestHex: string,
  lockTimeoutMs: number,
): Promise<ApplySummary> {
  const { orgId, branchId, operatorId } = ctx;
  if (orgId === null || branchId === null) throw new Error('an organization and a branch are required');
  await tx`select set_config('lock_timeout', ${`${Math.trunc(lockTimeoutMs)}ms`}, true)`;
  await tx`select set_config('statement_timeout', '120s', true)`;

  // 1. the batch
  const meta = await lockBatch(tx, batchId);
  if (meta.state === 'applied') return summaryOf(tx, batchId, true);

  // 2. state and approval
  if (meta.state !== 'validated') throw new ImportCliError('IMPORT_NOT_VALIDATED');
  if (meta.approvedDigestHex === null) throw new ImportCliError('IMPORT_APPROVAL_REQUIRED');
  if (digestHex.toLowerCase() !== meta.approvedDigestHex) throw new ImportCliError('IMPORT_STALE');

  // 3. staging is still what was validated
  const input = await loadDigestInput(tx, batchId);
  if (computeDigest(input).toString('hex') !== meta.validatedDigestHex) throw new ImportCliError('IMPORT_APPROVAL_REQUIRED');

  const plan = planOf(input);
  const phones = plan.members.map((m) => m.phone);

  // 4. the lock budget: one advisory lock per phone must fit the shared lock table
  const [limit] = await tx<{ budget: number }[]>`
    select (pg_catalog.current_setting('max_locks_per_transaction')::int
            * pg_catalog.current_setting('max_connections')::int / 2) as budget`;
  if (phones.length > (limit?.budget ?? 0)) throw new ImportCliError('LOCK_BUDGET');

  // 5. the per-phone locks, in ascending order (offset 0 fences the sort before the locks)
  await tx`
    select count(pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p, 0)))
      from (select p from unnest(${text(tx, phones)}::text[]) p order by p collate "C" offset 0) s`;

  // 6. collisions, now that no registration of these phones can start
  const hits = await tx<{ row_number: number }[]>`
    select row_number
      from app.import_collisions(
             ${batchId}::uuid,
             ${int4(tx, plan.members.map((m) => m.rowNumber))}::int[],
             ${text(tx, plan.members.map((m) => m.clientId))}::text[],
             ${text(tx, phones)}::text[])`;
  if (hits.length > 0) {
    throw new ImportCliError('IMPORT_COLLISION', [...new Set(hits.map((h) => h.row_number))].sort((a, b) => a - b));
  }

  // 7. staff, grants and prices are still what the manager approved (row locks)
  await tx`select app.import_recheck(${batchId}::uuid)`;

  // 8. the writes
  await write(tx, orgId, branchId, operatorId, batchId, meta.validatedDigestHex ?? '', plan);

  return summaryOf(tx, batchId, false);
}

async function write(
  tx: Tx,
  orgId: string,
  branchId: string,
  operatorId: string,
  batchId: string,
  digestHex: string,
  plan: Plan,
): Promise<void> {
  const { members, couples, sales, packages, packageRows } = plan;
  const n = members.length;
  const [batch] = await tx<{ source_system: string }[]>`select source_system from app.import_batches where id = ${batchId}`;
  if (batch === undefined) throw new ImportCliError('NOT_FOUND');

  expectRows(
    await tx`
      insert into app.customers (id, organization_id, display_name, name_he, name_en,
                                 first_name_he, last_name_he, first_name_en, last_name_en, gender, birth_date, email)
      select x.id::uuid, ${orgId}::uuid, coalesce(x.name_he, x.name_en, ''), x.name_he, x.name_en,
             x.fh, x.lh, x.fe, x.le, x.gender, x.birth_date::date, x.email
        from unnest(
               ${text(tx, members.map((m) => m.customerId))}::text[],
               ${text(tx, members.map((m) => m.nameHe))}::text[],
               ${text(tx, members.map((m) => m.nameEn))}::text[],
               ${text(tx, members.map((m) => m.firstNameHe))}::text[],
               ${text(tx, members.map((m) => m.lastNameHe))}::text[],
               ${text(tx, members.map((m) => m.firstNameEn))}::text[],
               ${text(tx, members.map((m) => m.lastNameEn))}::text[],
               ${text(tx, members.map((m) => m.gender))}::text[],
               ${text(tx, members.map((m) => m.birthDate))}::text[],
               ${text(tx, members.map((m) => m.email))}::text[])
             as x (id, name_he, name_en, fh, lh, fe, le, gender, birth_date, email)`,
    n,
  );
  expectRows(
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      select ${orgId}::uuid, x.customer::uuid, x.client
        from unnest(${text(tx, members.map((m) => m.customerId))}::text[], ${text(tx, members.map((m) => m.clientId))}::text[])
             as x (customer, client)`,
    n,
  );
  expectRows(
    await tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, membership_expires_on,
         workout_history_state, import_row_id)
      select x.id::uuid, ${orgId}::uuid, ${branchId}::uuid, x.customer::uuid, x.phone, x.active::boolean,
             x.mexp::date, x.history, r.id
        from unnest(
               ${text(tx, members.map((m) => m.memberId))}::text[],
               ${text(tx, members.map((m) => m.customerId))}::text[],
               ${text(tx, members.map((m) => m.phone))}::text[],
               ${text(tx, members.map((m) => bool(m.active)))}::text[],
               ${text(tx, members.map((m) => m.membershipExpiresOn))}::text[],
               ${text(tx, members.map((m) => m.history))}::text[],
               ${int4(tx, members.map((m) => m.rowNumber))}::int[])
             as x (id, customer, phone, active, mexp, history, rn)
        join app.import_rows r on r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    n,
  );
  expectRows(
    await tx`
      insert into app.phone_registry (id, organization_id, branch_id, member_id, phone_e164, import_row_id)
      select x.id::uuid, ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.phone, r.id
        from unnest(
               ${text(tx, members.map((m) => m.registryId))}::text[],
               ${text(tx, members.map((m) => m.memberId))}::text[],
               ${text(tx, members.map((m) => m.phone))}::text[],
               ${int4(tx, members.map((m) => m.rowNumber))}::int[])
             as x (id, member, phone, rn)
        join app.import_rows r on r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    n,
  );
  expectRows(
    await tx`
      insert into app.admission_events
        (organization_id, branch_id, member_id, registry_id, event_kind, actor_role, actor_operator_id)
      select ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.registry::uuid, 'register', 'operator',
             ${operatorId}::uuid
        from unnest(${text(tx, members.map((m) => m.memberId))}::text[], ${text(tx, members.map((m) => m.registryId))}::text[])
             as x (member, registry)`,
    n,
  );

  const trained = members.filter((m) => m.trainerStaffId !== null);
  expectRows(
    await tx`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role, actor_operator_id)
      select ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.staff::uuid, pg_catalog.now(), 'import', 'operator',
             ${operatorId}::uuid
        from unnest(${text(tx, trained.map((m) => m.memberId))}::text[], ${text(tx, trained.map((m) => m.trainerStaffId))}::text[])
             as x (member, staff)`,
    trained.length,
  );
  const advised = members.filter((m) => m.consultantStaffId !== null);
  expectRows(
    await tx`
      insert into app.consultant_assignments
        (organization_id, branch_id, member_id, consultant_staff_id, valid_from, reason, actor_role, actor_operator_id)
      select ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.staff::uuid, pg_catalog.now(), 'import', 'operator',
             ${operatorId}::uuid
        from unnest(${text(tx, advised.map((m) => m.memberId))}::text[], ${text(tx, advised.map((m) => m.consultantStaffId))}::text[])
             as x (member, staff)`,
    advised.length,
  );

  expectRows(
    await tx`
      insert into app.couples (id, organization_id, branch_id, member_a, member_b, import_batch_id)
      select x.id::uuid, ${orgId}::uuid, ${branchId}::uuid, x.a::uuid, x.b::uuid, ${batchId}::uuid
        from unnest(
               ${text(tx, couples.map((c) => c.id))}::text[],
               ${text(tx, couples.map((c) => c.memberA))}::text[],
               ${text(tx, couples.map((c) => c.memberB))}::text[])
             as x (id, a, b)`,
    couples.length,
  );
  const coupled = members.filter((m) => m.coupleId !== null);
  expectRows(
    await tx`
      update app.member_records m
         set couple_id = x.couple::uuid
        from unnest(${text(tx, coupled.map((m) => m.memberId))}::text[], ${text(tx, coupled.map((m) => m.coupleId))}::text[])
             as x (member, couple)
       where m.organization_id = ${orgId}::uuid and m.branch_id = ${branchId}::uuid and m.id = x.member::uuid`,
    coupled.length,
  );

  // The ledger entries and the operation record share this id. The hash is the approved digest.
  const operationId = randomUUID();
  expectRows(
    await tx`
      insert into app.api_operations
        (id, organization_id, branch_id, request_principal_id, account_id, operation_kind, idempotency_key,
         request_hash, state, http_status, replay_until, finished_at)
      values (${operationId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${operatorId}::uuid, null, 'import.apply',
              ${batchId}, decode(${digestHex}, 'hex'), 'succeeded', 200, pg_catalog.now() + interval '1 day',
              pg_catalog.now())`,
    1,
  );

  expectRows(
    await tx`
      insert into app.package_sales
        (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id,
         couple_id, import_row_id)
      select x.id::uuid, ${orgId}::uuid, ${branchId}::uuid, 'import', x.kind, x.size::smallint, x.level::smallint,
             x.price::bigint, null, x.sold_on::date, x.member::uuid, x.couple::uuid, r.id
        from unnest(
               ${text(tx, sales.map((s) => s.id))}::text[],
               ${text(tx, sales.map((s) => s.kind))}::text[],
               ${text(tx, sales.map((s) => String(s.size)))}::text[],
               ${text(tx, sales.map((s) => String(s.level)))}::text[],
               ${text(tx, sales.map((s) => String(s.priceMinor)))}::text[],
               ${text(tx, sales.map((s) => s.soldOn))}::text[],
               ${text(tx, sales.map((s) => s.memberId))}::text[],
               ${text(tx, sales.map((s) => s.coupleId))}::text[],
               ${int4(tx, sales.map((s) => s.memberRow))}::int[])
             as x (id, kind, size, level, price, sold_on, member, couple, rn)
        join app.import_rows r on r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    sales.length,
  );

  expectRows(
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at, source, import_row_id,
         price_per_workout_minor, kind, couple_purchase_id, sale_id)
      select x.id::uuid, ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.count::int, x.used::int,
             x.expires_on::date, (x.sold_on::date::timestamp AT TIME ZONE 'Asia/Jerusalem'), 'import', r.id,
             x.per_workout::int, x.kind, x.purchase::uuid, x.sale::uuid
        from unnest(
               ${text(tx, packages.map((p) => p.id))}::text[],
               ${text(tx, packages.map((p) => p.memberId))}::text[],
               ${text(tx, packages.map((p) => String(p.count)))}::text[],
               ${text(tx, packages.map((p) => String(p.used)))}::text[],
               ${text(tx, packages.map((p) => p.expiresOn))}::text[],
               ${text(tx, packages.map((p) => p.soldOn))}::text[],
               ${text(tx, packages.map((p) => (p.pricePerWorkoutMinor === null ? null : String(p.pricePerWorkoutMinor))))}::text[],
               ${text(tx, packages.map((p) => p.kind))}::text[],
               ${text(tx, packages.map((p) => p.couplePurchaseId))}::text[],
               ${text(tx, packages.map((p) => p.saleId))}::text[],
               ${int4(tx, packages.map((p) => p.memberRow))}::int[])
             as x (id, member, count, used, expires_on, sold_on, per_workout, kind, purchase, sale, rn)
        join app.import_rows r on r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    packages.length,
  );

  // an opening entry of +count per package, then an import_used entry of -used where something was already used
  const entries = packages.flatMap((p) => [
    { packageId: p.id, memberId: p.memberId, kind: 'opening', delta: p.count },
    ...(p.used > 0 ? [{ packageId: p.id, memberId: p.memberId, kind: 'import_used', delta: -p.used }] : []),
  ]);
  expectRows(
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_role, actor_operator_id,
         operation_id)
      select ${orgId}::uuid, ${branchId}::uuid, x.member::uuid, x.package::uuid, x.kind, x.delta::int, 'import',
             'operator', ${operatorId}::uuid, ${operationId}::uuid
        from unnest(
               ${text(tx, entries.map((e) => e.memberId))}::text[],
               ${text(tx, entries.map((e) => e.packageId))}::text[],
               ${text(tx, entries.map((e) => e.kind))}::text[],
               ${text(tx, entries.map((e) => String(e.delta)))}::text[])
             as x (member, package, kind, delta)`,
    entries.length,
  );

  expectRows(
    await tx`
      insert into app.import_source_links
        (organization_id, branch_id, source_system, external_member_key, member_id, import_row_id)
      select ${orgId}::uuid, ${branchId}::uuid, ${batch.source_system}, x.client, x.member::uuid, r.id
        from unnest(
               ${text(tx, members.map((m) => m.clientId))}::text[],
               ${text(tx, members.map((m) => m.memberId))}::text[],
               ${int4(tx, members.map((m) => m.rowNumber))}::int[])
             as x (client, member, rn)
        join app.import_rows r on r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    n,
  );

  expectRows(
    await tx`
      update app.import_rows r
         set state = 'applied', member_id = x.member::uuid
        from unnest(${int4(tx, members.map((m) => m.rowNumber))}::int[], ${text(tx, members.map((m) => m.memberId))}::text[])
             as x (rn, member)
       where r.batch_id = ${batchId}::uuid and r.row_number = x.rn`,
    n,
  );
  expectRows(
    await tx`
      update app.import_package_rows p
         set state = 'applied', sale_id = x.sale::uuid, package_id = x.package::uuid,
             partner_package_id = x.partner::uuid
        from unnest(
               ${int4(tx, packageRows.map((r) => r.rowNumber))}::int[],
               ${text(tx, packageRows.map((r) => r.saleId))}::text[],
               ${text(tx, packageRows.map((r) => r.packageId))}::text[],
               ${text(tx, packageRows.map((r) => r.partnerPackageId))}::text[])
             as x (rn, sale, package, partner)
       where p.batch_id = ${batchId}::uuid and p.row_number = x.rn`,
    packageRows.length,
  );
  // last: the audit row (a trigger) counts the applied package rows
  expectRows(
    await tx`update app.import_batches set state = 'applied', applied_at = pg_catalog.now() where id = ${batchId}`,
    1,
  );
}
