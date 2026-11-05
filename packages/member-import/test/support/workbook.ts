import type ExcelJS from 'exceljs';
import { loadWorkbook, saveWorkbook } from '../../src/xlsx-io.js';
import { MEMBER_COLUMNS, PACKAGE_COLUMNS, DATA_FIRST_ROW, SHEET, type Column } from '../../src/template-v1.js';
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

/** Starts from the template and fills rows from row 3, by column key. */
export async function buildWorkbook(
  members: Record<string, unknown>[],
  packages: Record<string, unknown>[],
  opts: { version?: number; edit?: (wb: ExcelJS.Workbook) => void } = {},
): Promise<Buffer> {
  const wb = await loadWorkbook(await writeTemplate());
  fill(wb.getWorksheet(SHEET.members)!, MEMBER_COLUMNS, members);
  fill(wb.getWorksheet(SHEET.packages)!, PACKAGE_COLUMNS, packages);
  if (opts.version !== undefined) wb.getWorksheet(SHEET.info)!.getCell('B1').value = opts.version;
  opts.edit?.(wb);
  return saveWorkbook(wb);
}
