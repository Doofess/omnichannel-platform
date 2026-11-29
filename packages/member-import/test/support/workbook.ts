import type ExcelJS from 'exceljs';
import { loadWorkbook, saveWorkbook } from '../../src/xlsx-io.js';
import { MEMBER_COLUMNS, PACKAGE_COLUMNS, DATA_FIRST_ROW, DATE_FORMAT, SHEET, type Column } from '../../src/template-v1.js';
import { MEMBER_COLUMNS_V2 } from '../../src/template-v2.js';
import { MEMBER_COLUMNS_V3 } from '../../src/template-v3.js';
import { MEMBER_COLUMNS_V4 } from '../../src/template-v4.js';
import { writeTemplate } from '../../src/template.js';
import { asV4Row } from './v4.js';

const pad4 = (n: number): string => String(n).padStart(4, '0');

/** A synthetic Israeli mobile: 050000NNNN and +97250000NNNN. */
export function syntheticMobile(n: number): { local: string; e164: string } {
  return { local: `050000${pad4(n)}`, e164: `+97250000${pad4(n)}` };
}

function fill(ws: ExcelJS.Worksheet, columns: readonly Column[], rows: Record<string, unknown>[]): void {
  rows.forEach((row, i) => {
    for (const [key, value] of Object.entries(row)) {
      const col = columns.findIndex((c) => c.key === key);
      if (col < 0) throw new Error(`unknown column key in test data: ${key}`);
      const cell = ws.getCell(DATA_FIRST_ROW + i, col + 1);
      cell.value = value as ExcelJS.CellValue;
      // A date value is read back as a date only when the cell has a date format; the template's own formats belong to its columns.
      if (columns[col]!.kind === 'date') cell.numFmt = DATE_FORMAT;
    }
  });
}

/** Rewrites the two header rows of the Members sheet to the given column set, whatever shape the template had. */
function setMemberHeader(ws: ExcelJS.Worksheet, columns: readonly Column[]): void {
  for (let c = 1; c <= Math.max(columns.length, MEMBER_COLUMNS_V4.length) + 2; c++) {
    ws.getCell(1, c).value = columns[c - 1]?.label ?? null;
    ws.getCell(2, c).value = columns[c - 1]?.key ?? null;
    // The template formats its own columns; the other version's formats must not stay on these ones (a date format turns 12 into a date).
    const kind = columns[c - 1]?.kind;
    ws.getColumn(c).numFmt = kind === 'text' ? '@' : kind === 'date' ? DATE_FORMAT : 'General';
  }
}

/**
 * Starts from the template and fills rows from row 3, by column key. `version` 4 (the default) gives the current
 * columns (the four name parts, `gender`, `birth_date`, `email`), and a row given with the old `full_name`, `name_he` or
 * `name_en` key becomes a version 4 row with that language's two parts and a default gender and birth date (`asV4Row`).
 * 1, 2 and 3 write the old column sets, only so that the reader's refusal of them can be tested; any other number also
 * gets the version 2 columns. The number is written into the info sheet as the version, so 5 or 0 makes a file the
 * reader must refuse.
 */
export async function buildWorkbook(
  members: Record<string, unknown>[],
  packages: Record<string, unknown>[],
  opts: { version?: number; edit?: (wb: ExcelJS.Workbook) => void } = {},
): Promise<Buffer> {
  const version = opts.version ?? 4;
  const memberColumns =
    version === 1 ? MEMBER_COLUMNS : version === 3 ? MEMBER_COLUMNS_V3 : version === 4 ? MEMBER_COLUMNS_V4 : MEMBER_COLUMNS_V2;
  const wb = await loadWorkbook(await writeTemplate());
  const membersSheet = wb.getWorksheet(SHEET.members)!;
  setMemberHeader(membersSheet, memberColumns);
  fill(membersSheet, memberColumns, version === 4 ? members.map(asV4Row) : members);
  fill(wb.getWorksheet(SHEET.packages)!, PACKAGE_COLUMNS, packages);
  wb.getWorksheet(SHEET.info)!.getCell('B1').value = version;
  opts.edit?.(wb);
  return saveWorkbook(wb);
}
