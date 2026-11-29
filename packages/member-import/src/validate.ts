import { joinName, nameIn, type Gender, type ImportIssueCode, type ImportIssueField } from '@omni/api-contract';
import type { CellRead } from './cells.js';
import {
  activity,
  birthDate as normaliseBirthDate,
  clientId as normaliseClientId,
  email as normaliseEmail,
  gender as normaliseGender,
  personNameParts,
  localDate,
  packageKind,
  phone as normalisePhone,
  shekelsToAgorot,
  wholeNumber,
  type Norm,
} from './normalise.js';
import type { RawRow, RawWorkbook } from './reader.js';

export interface StaffEntry {
  staffNumber: number;
  staffId: string;
  displayName: string;
  kind: 'trainer' | 'consultant';
}

export interface PriceEntry {
  id: string;
  kind: 'personal' | 'couples';
  size: number;
  level: number;
  priceMinor: number;
}

export interface Collision {
  rowNumber: number;
  field: 'external_member_key' | 'phone_e164';
  code: 'collision' | 'staff_phone';
}

export interface ValidationContext {
  /** The cutover date, YYYY-MM-DD. */
  cutover: string;
  /** The import's run date in Asia/Jerusalem, YYYY-MM-DD (`todayInJerusalem`): a birth date after it is invalid. */
  today: string;
  staff: StaffEntry[];
  prices: PriceEntry[];
  collisions: Collision[];
}

export interface Issue {
  field: ImportIssueField;
  code: ImportIssueCode;
}

export type PackageKind = 'personal' | 'couples' | 'counselling';

export interface IncludedMember {
  rowNumber: number;
  clientId: string;
  /** The full name per language, `joinName` of its two parts (D544): what the report shows and staging stores beside the parts. */
  nameHe: string | null;
  nameEn: string | null;
  /** The four name parts of template version 4; null in each language the row has no name in. */
  firstNameHe: string | null;
  lastNameHe: string | null;
  firstNameEn: string | null;
  lastNameEn: string | null;
  /** Always set by validation; null only in the read-back of a batch staged before template version 3. */
  gender: Gender | null;
  birthDate: string | null;
  email: string | null;
  phone: string;
  active: boolean;
  membershipExpiresOn: string | null;
  trainerNo: string | null;
  trainerStaffId: string | null;
  consultantNo: string | null;
  consultantStaffId: string | null;
  partnerClientId: string | null;
}

export interface IncludedPackage {
  rowNumber: number;
  clientId: string;
  partnerClientId: string | null;
  kind: PackageKind;
  size: number;
  level: number | null;
  soldOn: string;
  expiresOn: string | null;
  remaining: number;
  partnerRemaining: number | null;
  listPriceMinor: number | null;
  pricePerWorkoutMinor: number | null;
  priceId: string | null;
}

export interface ExcludedRow {
  sheet: 'members' | 'packages';
  rowNumber: number;
  /** For the report only; set when the cell normalised. */
  clientId: string | null;
  /** For the report only: the Hebrew name, else the English one, set when the name cells normalised. */
  fullName: string | null;
  issues: Issue[];
}

/** Keyed by staff serial number. */
export interface StaffMappings {
  trainer: Record<string, string>;
  consultant: Record<string, string>;
}

export interface Validation {
  members: IncludedMember[];
  packages: IncludedPackage[];
  excluded: ExcludedRow[];
  /** Package rows whose client ID matches no member row. */
  orphanPackageRows: number[];
  staffMappings: StaffMappings;
  priceSnapshot: PriceEntry[];
}

const COUPLES_AND_PERSONAL_SIZES: readonly number[] = [1, 6, 12, 24, 48];
const COUNSELLING_MAX_SIZE = 100;
/** package_sales.level is a smallint between 1 and 9. */
const LEVEL_MIN = 1;
const LEVEL_MAX = 9;

type Cells = Readonly<Record<string, CellRead>>;

function addIssue(list: Issue[], field: ImportIssueField, code: ImportIssueCode): void {
  if (!list.some((i) => i.field === field && i.code === code)) list.push({ field, code });
}

/** A normalised value, or null with the issue recorded. */
function take<T>(issues: Issue[], field: ImportIssueField, result: Norm<T>): T | null {
  if (result.ok) return result.value;
  addIssue(issues, field, result.code);
  return null;
}

/** Blank is null and no issue; anything else is normalised and a failure is recorded. */
function takeOptional<T>(issues: Issue[], field: ImportIssueField, cell: CellRead, f: (c: CellRead) => Norm<T>): T | null {
  return cell.kind === 'blank' ? null : take(issues, field, f(cell));
}

interface MemberRow {
  rowNumber: number;
  issues: Issue[];
  clientId: string | null;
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
  trainerNo: number | null;
  trainerCellBlank: boolean;
  consultantNo: number | null;
  partnerId: string | null;
  partner: MemberRow | undefined;
  needsTrainer: boolean;
}

interface PackageRow {
  rowNumber: number;
  /** Issues of the row itself; a cascade is not one of them. */
  own: Issue[];
  cascade: boolean;
  clientId: string | null;
  owner: MemberRow | undefined;
  /** For a couples package: the owner's partner row. */
  partner: MemberRow | undefined;
  kind: PackageKind | null;
  size: number | null;
  level: number | null;
  soldOn: string | null;
  expiresOn: string | null;
  remaining: number | null;
  partnerRemaining: number | null;
  price: PriceEntry | undefined;
  pricePerWorkoutMinor: number | null;
}

function readMember(
  row: RawRow,
  today: string,
  staffKey: (kind: StaffEntry['kind'], no: number) => StaffEntry | undefined,
): MemberRow {
  const c: Cells = row.cells;
  const issues: Issue[] = [];
  const cell = (key: string): CellRead => c[key] ?? { kind: 'blank' };
  // The names have one issue field (display_name) for all four part columns; the report says which row.
  const clientId = take(issues, 'external_member_key', normaliseClientId(cell('client_id')));
  const names = personNameParts(c);
  if (!names.ok) for (const code of names.codes) addIssue(issues, 'display_name', code);
  const parts = names.ok ? names.value : null;
  const m: MemberRow = {
    rowNumber: row.rowNumber,
    issues,
    clientId,
    nameHe: parts === null ? null : joinName(parts.first_name_he, parts.last_name_he),
    nameEn: parts === null ? null : joinName(parts.first_name_en, parts.last_name_en),
    firstNameHe: parts?.first_name_he ?? null,
    lastNameHe: parts?.last_name_he ?? null,
    firstNameEn: parts?.first_name_en ?? null,
    lastNameEn: parts?.last_name_en ?? null,
    // Required in every row (D468): a version 1 or 2 file has no such cells, so each of its rows is missing both.
    gender: take(issues, 'gender', normaliseGender(cell('gender'))),
    birthDate: take(issues, 'birth_date', normaliseBirthDate(cell('birth_date'), today)),
    email: takeOptional(issues, 'email', cell('email'), normaliseEmail),
    phone: take(issues, 'phone_e164', normalisePhone(cell('phone'))),
    active: take(issues, 'active', activity(cell('active'))),
    membershipExpiresOn: takeOptional(issues, 'membership_expires_on', cell('membership_expires_on'), localDate),
    trainerNo: takeOptional(issues, 'trainer_external_key', cell('trainer_no'), wholeNumber),
    trainerCellBlank: cell('trainer_no').kind === 'blank',
    consultantNo: takeOptional(issues, 'consultant_external_key', cell('consultant_no'), wholeNumber),
    partnerId: takeOptional(issues, 'partner_external_key', cell('partner_client_id'), normaliseClientId),
    partner: undefined,
    needsTrainer: false,
  };
  if (m.trainerNo !== null && staffKey('trainer', m.trainerNo) === undefined) addIssue(issues, 'trainer_external_key', 'foreign');
  if (m.consultantNo !== null && staffKey('consultant', m.consultantNo) === undefined) {
    addIssue(issues, 'consultant_external_key', 'foreign');
  }
  return m;
}

function readPackage(row: RawRow, ctx: ValidationContext, byClient: Map<string, MemberRow[]>): PackageRow {
  const c: Cells = row.cells;
  const own: Issue[] = [];
  const cell = (key: string): CellRead => c[key] ?? { kind: 'blank' };

  const clientId = take(own, 'external_member_key', normaliseClientId(cell('client_id')));
  const owner = clientId === null ? undefined : byClient.get(clientId)?.[0];
  if (clientId !== null && owner === undefined) addIssue(own, 'external_member_key', 'foreign');

  const kind = take(own, 'kind', packageKind(cell('kind')));
  const size = take(own, 'size', wholeNumber(cell('size')));
  const sizeOk =
    size !== null &&
    kind !== null &&
    (kind === 'counselling' ? size >= 1 && size <= COUNSELLING_MAX_SIZE : COUPLES_AND_PERSONAL_SIZES.includes(size));
  if (size !== null && kind !== null && !sizeOk) addIssue(own, 'size', 'invalid');

  let level: number | null = null;
  let price: PriceEntry | undefined;
  if (kind === 'counselling') {
    if (cell('level').kind !== 'blank') addIssue(own, 'level', 'invalid');
  } else if (kind !== null) {
    level = take(own, 'level', wholeNumber(cell('level')));
    if (level !== null && (level < LEVEL_MIN || level > LEVEL_MAX)) {
      addIssue(own, 'level', 'invalid');
      level = null;
    }
    if (level !== null && sizeOk) {
      price = ctx.prices.find((p) => p.kind === kind && p.size === size && p.level === level);
      if (price === undefined) addIssue(own, 'level', 'not_listed');
    }
  }

  const soldOn = take(own, 'sold_on', localDate(cell('sold_on')));
  if (soldOn !== null && soldOn > ctx.cutover) addIssue(own, 'sold_on', 'invalid');
  const expiresOn = takeOptional(own, 'expires_on', cell('expires_on'), localDate);
  if (soldOn !== null && expiresOn !== null && expiresOn < soldOn) addIssue(own, 'expires_on', 'invalid');

  const remaining = take(own, 'remaining_workouts', wholeNumber(cell('remaining')));
  if (remaining !== null && sizeOk && remaining > size) addIssue(own, 'remaining_workouts', 'invalid');

  let partnerRemaining: number | null = null;
  if (kind === 'couples') {
    partnerRemaining = take(own, 'partner_remaining', wholeNumber(cell('partner_remaining')));
    if (partnerRemaining !== null && sizeOk && partnerRemaining > size) addIssue(own, 'partner_remaining', 'invalid');
  } else if (cell('partner_remaining').kind !== 'blank') {
    addIssue(own, 'partner_remaining', 'invalid');
  }

  let pricePerWorkoutMinor: number | null = null;
  if (kind === 'counselling') {
    pricePerWorkoutMinor = takeOptional(own, 'price_per_workout_minor', cell('session_price'), shekelsToAgorot);
  } else if (cell('session_price').kind !== 'blank') {
    addIssue(own, 'price_per_workout_minor', 'invalid');
  }

  // A couples sale cannot be recorded without its couple, even when fully used (plan item 19).
  let partner: MemberRow | undefined;
  if (kind === 'couples' && owner !== undefined) {
    partner = owner.partner;
    if (partner === undefined || partner === owner) {
      partner = undefined;
      addIssue(own, 'partner_external_key', 'mismatch');
    }
  }

  return {
    rowNumber: row.rowNumber,
    own,
    cascade: false,
    clientId,
    owner,
    partner,
    kind,
    size,
    level,
    soldOn,
    expiresOn,
    remaining,
    partnerRemaining,
    price,
    pricePerWorkoutMinor,
  };
}

function groupBy<T>(items: T[], key: (item: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** The member rows whose client ID and phone both normalise, for the database collision probe. */
export function probeKeys(raw: RawWorkbook): { rowNumbers: number[]; clientIds: string[]; phones: string[] } {
  const out = { rowNumbers: [] as number[], clientIds: [] as string[], phones: [] as string[] };
  for (const row of raw.members) {
    const id = normaliseClientId(row.cells['client_id'] ?? { kind: 'blank' });
    const phone = normalisePhone(row.cells['phone'] ?? { kind: 'blank' });
    if (!id.ok || !phone.ok) continue;
    out.rowNumbers.push(row.rowNumber);
    out.clientIds.push(id.value);
    out.phones.push(phone.value);
  }
  return out;
}

/** Today's date in Asia/Jerusalem as YYYY-MM-DD (the en-CA format is year-month-day). */
export function todayInJerusalem(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function validateWorkbook(raw: RawWorkbook, ctx: ValidationContext): Validation {
  const staffByKey = new Map(ctx.staff.map((s) => [`${s.kind}:${s.staffNumber}`, s]));
  const staffEntry = (kind: StaffEntry['kind'], no: number): StaffEntry | undefined => staffByKey.get(`${kind}:${no}`);

  // 1-2. Normalise every cell.
  const members = raw.members.map((row) => readMember(row, ctx.today, staffEntry));
  const byClient = groupBy(members, (m) => m.clientId);

  // 3. Duplicates: every row that shares the value.
  for (const rows of byClient.values()) if (rows.length > 1) for (const m of rows) addIssue(m.issues, 'external_member_key', 'duplicate');
  for (const rows of groupBy(members, (m) => m.phone).values()) {
    if (rows.length > 1) for (const m of rows) addIssue(m.issues, 'phone_e164', 'duplicate');
  }

  // 4. Collisions with the database.
  const byRow = new Map(members.map((m) => [m.rowNumber, m]));
  for (const collision of ctx.collisions) {
    const m = byRow.get(collision.rowNumber);
    if (m) addIssue(m.issues, collision.field, collision.code);
  }

  // 7. Couples on the Members sheet.
  for (const m of members) {
    if (m.partnerId === null || m.clientId === null) continue;
    if (m.partnerId === m.clientId) {
      addIssue(m.issues, 'partner_external_key', 'invalid');
      continue;
    }
    const partner = byClient.get(m.partnerId)?.[0];
    if (partner === undefined) {
      addIssue(m.issues, 'partner_external_key', 'foreign');
      continue;
    }
    m.partner = partner;
    if (partner.partnerId !== m.clientId) {
      addIssue(m.issues, 'partner_external_key', 'mismatch');
      addIssue(partner.issues, 'partner_external_key', 'mismatch');
    } else if (m.trainerNo !== null && partner.trainerNo !== null && m.trainerNo !== partner.trainerNo) {
      addIssue(m.issues, 'trainer_external_key', 'mismatch');
      addIssue(partner.issues, 'trainer_external_key', 'mismatch');
    }
  }

  // 6. Packages.
  const packages = raw.packages.map((row) => readPackage(row, ctx, byClient));
  const orphanPackageRows = packages
    .filter((p) => p.owner === undefined)
    .map((p) => p.rowNumber);

  // 5. A trainer is required for a partner, or workouts left on a personal or couples package on that member's side.
  for (const m of members) if (m.partnerId !== null) m.needsTrainer = true;
  for (const p of packages) {
    if (p.kind !== 'personal' && p.kind !== 'couples') continue;
    if (p.owner !== undefined && p.remaining !== null && p.remaining > 0) p.owner.needsTrainer = true;
    if (p.kind === 'couples' && p.partner !== undefined && p.partnerRemaining !== null && p.partnerRemaining > 0) {
      p.partner.needsTrainer = true;
    }
  }
  for (const m of members) if (m.needsTrainer && m.trainerCellBlank) addIssue(m.issues, 'trainer_external_key', 'missing');

  // 8. Fixed-point exclusion (D351). A package error leaves out both the owner and the couples partner.
  for (const p of packages) {
    if (p.own.length === 0) continue;
    if (p.owner) addIssue(p.owner.issues, 'packages', 'cascade');
    if (p.partner) addIssue(p.partner.issues, 'packages', 'cascade');
  }
  for (let changed = true; changed; ) {
    changed = false;
    const excluded = new Set(members.filter((m) => m.issues.length > 0));
    for (const m of members) {
      if (excluded.has(m) || m.partner === undefined || !excluded.has(m.partner)) continue;
      addIssue(m.issues, 'partner_external_key', 'cascade');
      changed = true;
    }
  }
  for (const p of packages) p.cascade = p.own.length === 0 && p.owner !== undefined && p.owner.issues.length > 0;

  // 9. Collect.
  const includedMembers: IncludedMember[] = [];
  const includedPackages: IncludedPackage[] = [];
  const excluded: ExcludedRow[] = [];
  const staffMappings: StaffMappings = { trainer: {}, consultant: {} };
  const snapshot = new Map<string, PriceEntry>();

  for (const m of members) {
    if (m.issues.length > 0) {
      excluded.push({ sheet: 'members', rowNumber: m.rowNumber, clientId: m.clientId, fullName: nameIn(m.nameHe, m.nameEn, 'he') || null, issues: m.issues });
      continue;
    }
    const trainer = m.trainerNo === null ? undefined : staffEntry('trainer', m.trainerNo);
    const consultant = m.consultantNo === null ? undefined : staffEntry('consultant', m.consultantNo);
    if (trainer) staffMappings.trainer[String(trainer.staffNumber)] = trainer.staffId;
    if (consultant) staffMappings.consultant[String(consultant.staffNumber)] = consultant.staffId;
    includedMembers.push({
      rowNumber: m.rowNumber,
      clientId: m.clientId!,
      nameHe: m.nameHe,
      nameEn: m.nameEn,
      firstNameHe: m.firstNameHe,
      lastNameHe: m.lastNameHe,
      firstNameEn: m.firstNameEn,
      lastNameEn: m.lastNameEn,
      gender: m.gender!,
      birthDate: m.birthDate!,
      email: m.email,
      phone: m.phone!,
      active: m.active!,
      membershipExpiresOn: m.membershipExpiresOn,
      trainerNo: trainer ? String(trainer.staffNumber) : null,
      trainerStaffId: trainer?.staffId ?? null,
      consultantNo: consultant ? String(consultant.staffNumber) : null,
      consultantStaffId: consultant?.staffId ?? null,
      partnerClientId: m.partnerId,
    });
  }

  for (const p of packages) {
    if (p.own.length > 0 || p.cascade) {
      const issues = p.own.length > 0 ? p.own : [{ field: 'external_member_key' as const, code: 'cascade' as const }];
      excluded.push({ sheet: 'packages', rowNumber: p.rowNumber, clientId: p.clientId, fullName: null, issues });
      continue;
    }
    if (p.price) snapshot.set(p.price.id, p.price);
    includedPackages.push({
      rowNumber: p.rowNumber,
      clientId: p.clientId!,
      partnerClientId: p.partner?.clientId ?? null,
      kind: p.kind!,
      size: p.size!,
      level: p.level,
      soldOn: p.soldOn!,
      expiresOn: p.expiresOn,
      remaining: p.remaining!,
      partnerRemaining: p.partnerRemaining,
      listPriceMinor: p.price?.priceMinor ?? null,
      pricePerWorkoutMinor: p.pricePerWorkoutMinor,
      priceId: p.price?.id ?? null,
    });
  }

  return {
    members: includedMembers,
    packages: includedPackages,
    excluded,
    orphanPackageRows,
    staffMappings,
    priceSnapshot: [...snapshot.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}
