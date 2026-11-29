import ExcelJS from 'exceljs';
import { saveWorkbook } from './xlsx-io.js';
import {
  DATA_FIRST_ROW,
  DATE_FORMAT,
  INFO_LABEL,
  SHEET,
  TEMPLATE_DATA_ROWS,
  PACKAGE_COLUMNS,
  type Column,
} from './template-v1.js';
import { MEMBER_COLUMNS_V4, TEMPLATE_VERSION } from './template-v4.js';

function addDataSheet(wb: ExcelJS.Workbook, name: string, columns: readonly Column[]): void {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 2, rightToLeft: true }] });
  ws.getRow(1).values = columns.map((c) => c.label);
  ws.getRow(2).values = columns.map((c) => c.key);
  ws.getRow(1).font = { bold: true };
  ws.getRow(2).font = { color: { argb: 'FF666666' } };

  columns.forEach((c, i) => {
    const column = ws.getColumn(i + 1);
    column.width = Math.max(14, c.label.length + 4);
    if (c.kind === 'text') column.numFmt = '@';
    else if (c.kind === 'date') column.numFmt = DATE_FORMAT;
  });

  const lastRow = DATA_FIRST_ROW + TEMPLATE_DATA_ROWS - 1;
  columns.forEach((c, i) => {
    if (c.kind !== 'list' || !c.list) return;
    const formulae = [`"${c.list.join(',')}"`];
    for (let r = DATA_FIRST_ROW; r <= lastRow; r++) {
      ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: true, formulae };
    }
  });
}

/** Builds an empty version 4 template workbook (the first and last name in Hebrew and in English, then gender, birth date and email). The zip entries carry timestamps, so equal templates differ in bytes. */
export async function writeTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const info = wb.addWorksheet(SHEET.info, { views: [{ rightToLeft: true }] });
  info.getCell('A1').value = INFO_LABEL;
  info.getCell('B1').value = TEMPLATE_VERSION;
  info.getColumn(1).width = 20;
  addDataSheet(wb, SHEET.members, MEMBER_COLUMNS_V4);
  addDataSheet(wb, SHEET.packages, PACKAGE_COLUMNS);
  return saveWorkbook(wb);
}
