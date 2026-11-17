import type ExcelJS from 'exceljs';
import { loadWorkbook, saveWorkbook } from '../../src/xlsx-io.js';
import { MEMBER_COLUMNS, PACKAGE_COLUMNS, DATA_FIRST_ROW, DATE_FORMAT, SHEET, type Column } from '../../src/template-v1.js';
import { MEMBER_COLUMNS_V2 } from '../../src/template-v2.js';
import { writeTemplate } from '../../src/template.js';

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
      ws.getCell(DATA_FIRST_ROW + i, col + 1).value = value as ExcelJS.CellValue;
    }
  });
}

/** Rewrites the two header rows of the Members sheet to the given column set, whatever shape the template had. */
function setMemberHeader(ws: ExcelJS.Worksheet, columns: readonly Column[]): void {
  for (let c = 1; c <= Math.max(columns.length, MEMBER_COLUMNS_V2.length) + 2; c++) {
    ws.getCell(1, c).value = columns[c - 1]?.label ?? null;
    ws.getCell(2, c).value = columns[c - 1]?.key ?? null;
    // The template formats its own columns; the other version's formats must not stay on these ones (a date format turns 12 into a date).
    const kind = columns[c - 1]?.kind;
    ws.getColumn(c).numFmt = kind === 'text' ? '@' : kind === 'date' ? DATE_FORMAT : 'General';
  }
}

/**
 * Starts from the template and fills rows from row 3, by column key. `version` 1 (the default) gives a version 1
 * workbook with `full_name`; any other number gives the version 2 columns (`name_he`, `name_en`), and is written into
 * the info sheet as the version number, so 3 makes a file the reader must refuse.
 */
export async function buildWorkbook(
  members: Record<string, unknown>[],
  packages: Record<string, unknown>[],
  opts: { version?: number; edit?: (wb: ExcelJS.Workbook) => void } = {},
): Promise<Buffer> {
  const version = opts.version ?? 1;
  const memberColumns = version === 1 ? MEMBER_COLUMNS : MEMBER_COLUMNS_V2;
  const wb = await loadWorkbook(await writeTemplate());
  const membersSheet = wb.getWorksheet(SHEET.members)!;
  setMemberHeader(membersSheet, memberColumns);
  fill(membersSheet, memberColumns, members);
  fill(wb.getWorksheet(SHEET.packages)!, PACKAGE_COLUMNS, packages);
  wb.getWorksheet(SHEET.info)!.getCell('B1').value = version;
  opts.edit?.(wb);
  return saveWorkbook(wb);
}
