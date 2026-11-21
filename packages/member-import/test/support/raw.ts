import type { CellRead } from '../../src/cells.js';
import type { RawRow, RawWorkbook } from '../../src/reader.js';
import { MEMBER_COLUMNS, PACKAGE_COLUMNS, DATA_FIRST_ROW, type Column } from '../../src/template-v1.js';
import { MEMBER_COLUMNS_V2 } from '../../src/template-v2.js';
import { MEMBER_COLUMNS_V3 } from '../../src/template-v3.js';
import { asV3Row } from './v3.js';
import type { PriceEntry, StaffEntry, ValidationContext } from '../../src/validate.js';

/** undefined is a blank cell, a string a text cell, a number a number cell and a Date a date cell. */
function cell(value: unknown): CellRead {
  if (value === undefined || value === null) return { kind: 'blank' };
  if (typeof value === 'string') return { kind: 'text', text: value };
  if (typeof value === 'number') return { kind: 'number', value };
  if (value instanceof Date) return { kind: 'date', date: value };
  throw new Error('unsupported test cell');
}

function rows(columns: readonly Column[], data: Record<string, unknown>[], firstRow: number): RawRow[] {
  return data.map((row, i) => {
    for (const key of Object.keys(row)) {
      if (!columns.some((c) => c.key === key)) throw new Error(`unknown column key in test data: ${key}`);
    }
    const cells: Record<string, CellRead> = {};
    for (const c of columns) cells[c.key] = cell(row[c.key]);
    return { rowNumber: firstRow + i, cells };
  });
}

/** Builds a version 1 workbook's raw rows by column key (`full_name`, no gender or birth date). Members start at row 3 and packages at `packagesFrom` (default 3). */
export function rawV1(members: Record<string, unknown>[], packages: Record<string, unknown>[], packagesFrom = DATA_FIRST_ROW): RawWorkbook {
  return {
    templateVersion: 1,
    members: rows(MEMBER_COLUMNS, members, DATA_FIRST_ROW),
    packages: rows(PACKAGE_COLUMNS, packages, packagesFrom),
  };
}

/**
 * The same for the current version 3 workbook: a member row given with the old `full_name` key becomes `name_he`, and
 * gender and birth date get defaults unless the row names them (`asV3Row`).
 */
export function raw(members: Record<string, unknown>[], packages: Record<string, unknown>[], packagesFrom = DATA_FIRST_ROW): RawWorkbook {
  return {
    templateVersion: 3,
    members: rows(MEMBER_COLUMNS_V3, members.map(asV3Row), DATA_FIRST_ROW),
    packages: rows(PACKAGE_COLUMNS, packages, packagesFrom),
  };
}

/** The same for a version 2 workbook: member rows carry `name_he` and `name_en` instead of `full_name`. */
export function rawV2(members: Record<string, unknown>[], packages: Record<string, unknown>[], packagesFrom = DATA_FIRST_ROW): RawWorkbook {
  return {
    templateVersion: 2,
    members: rows(MEMBER_COLUMNS_V2, members, DATA_FIRST_ROW),
    packages: rows(PACKAGE_COLUMNS, packages, packagesFrom),
  };
}

/** A clean active member with trainer 12. Override with keys; `undefined` blanks the cell. */
export const member = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  client_id: '01234',
  full_name: 'מנוי בדיקה א',
  phone: '0500000001',
  active: 'פעיל',
  trainer_no: 12,
  ...over,
});

/** The version 2 form of `member`: a Hebrew name and no English name unless overridden. */
export const memberV2 = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  client_id: '01234',
  name_he: 'מנוי בדיקה א',
  phone: '0500000001',
  active: 'פעיל',
  trainer_no: 12,
  ...over,
});

/** A clean personal 12 / level 2 package with 5 left. */
export const pkg = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  client_id: '01234',
  kind: 'אישי',
  size: 12,
  level: '2',
  sold_on: '01/03/2026',
  remaining: 5,
  ...over,
});

export const T12 = '00000000-0000-4000-8000-000000000012';
export const T13 = '00000000-0000-4000-8000-000000000013';
export const C20 = '00000000-0000-4000-8000-000000000020';

export const staff: StaffEntry[] = [
  { staffNumber: 12, staffId: T12, displayName: 'מאמן בדיקה', kind: 'trainer' },
  { staffNumber: 13, staffId: T13, displayName: 'מאמנת בדיקה', kind: 'trainer' },
  { staffNumber: 20, staffId: C20, displayName: 'יועץ בדיקה', kind: 'consultant' },
];

export const P_PERSONAL_12_2: PriceEntry = { id: '00000000-0000-4000-8000-0000000000a1', kind: 'personal', size: 12, level: 2, priceMinor: 210000 };
export const P_PERSONAL_6_1: PriceEntry = { id: '00000000-0000-4000-8000-0000000000a2', kind: 'personal', size: 6, level: 1, priceMinor: 108000 };
export const P_COUPLES_12_1: PriceEntry = { id: '00000000-0000-4000-8000-0000000000a3', kind: 'couples', size: 12, level: 1, priceMinor: 288000 };

export const prices: PriceEntry[] = [P_PERSONAL_12_2, P_PERSONAL_6_1, P_COUPLES_12_1];

export const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  cutover: '2026-11-30',
  today: '2026-11-21',
  staff,
  prices,
  collisions: [],
  ...over,
});
