import type ExcelJS from 'exceljs';
import { loadWorkbook } from './xlsx-io.js';
import { normaliseText, readCell, type CellRead } from './cells.js';
import { DATA_FIRST_ROW, PACKAGE_COLUMNS, SHEET, type Column } from './template-v1.js';
import { MEMBER_COLUMNS_V4 } from './template-v4.js';

/**
 * The one template version the reader reads: 4, with the four name parts (`first_name_he`, `last_name_he`,
 * `first_name_en`, `last_name_en`, D544), `gender` (required in every row, D468), `birth_date` and `email`.
 */
export const CURRENT_VERSION = 4;
export type TemplateVersion = typeof CURRENT_VERSION;

/** What the operator is told when a file of an older version is refused. */
export const OUTDATED_HINT =
  `A version ${CURRENT_VERSION} file is needed (first and last names in four columns, gender in every row): ` +
  'write a new template with "member-import template --out <file>" and copy the rows into it.';

export type ImportFileErrorCode =
  | 'not_a_workbook'
  | 'sheet_missing'
  | 'template_version'
  | 'template_outdated'
  | 'header_mismatch';

export class ImportFileError extends Error {
  readonly code: ImportFileErrorCode;
  constructor(code: ImportFileErrorCode, message: string) {
    super(message);
    this.name = 'ImportFileError';
    this.code = code;
  }
}

export interface RawRow {
  rowNumber: number;
  cells: Readonly<Record<string, CellRead>>;
}

export interface RawWorkbook {
  templateVersion: TemplateVersion;
  members: RawRow[];
  packages: RawRow[];
}

function headerText(cell: ExcelJS.Cell): string | null {
  const read = readCell(cell.value);
  return read.kind === 'text' ? read.text : null;
}

/** Maps each template column to its worksheet column by the row-2 key, after checking the row-1 labels. */
function mapColumns(ws: ExcelJS.Worksheet, columns: readonly Column[]): Map<string, number> {
  const mapped = new Map<string, number>();
  const known = new Map(columns.map((c) => [c.key, c]));
  const keyRow = ws.getRow(2);
  const labelRow = ws.getRow(1);
  keyRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const read = readCell(cell.value);
    if (read.kind === 'blank') return;
    const key = read.kind === 'text' ? read.text : null;
    const column = key === null ? undefined : known.get(key);
    if (key === null || column === undefined) {
      throw new ImportFileError('header_mismatch', `${ws.name}: unknown column key in column ${colNumber}`);
    }
    if (mapped.has(key)) throw new ImportFileError('header_mismatch', `${ws.name}: duplicate column key ${key}`);
    if (headerText(labelRow.getCell(colNumber)) !== normaliseText(column.label)) {
      throw new ImportFileError('header_mismatch', `${ws.name}: the label of column ${key} does not match`);
    }
    mapped.set(key, colNumber);
  });
  for (const c of columns) {
    if (!mapped.has(c.key)) throw new ImportFileError('header_mismatch', `${ws.name}: column ${c.key} is missing`);
  }
  return mapped;
}

function readRows(ws: ExcelJS.Worksheet, columns: readonly Column[]): RawRow[] {
  const mapped = mapColumns(ws, columns);
  const rows: RawRow[] = [];
  for (let r = DATA_FIRST_ROW; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells: Record<string, CellRead> = {};
    let any = false;
    for (const c of columns) {
      const read = readCell(row.getCell(mapped.get(c.key)!).value);
      cells[c.key] = read;
      if (read.kind !== 'blank') any = true;
    }
    if (any) rows.push({ rowNumber: r, cells });
  }
  return rows;
}

/**
 * Versions 1 and 2 cannot carry the required gender and version 3 has no name parts, so such a file is refused once, as
 * a file (`template_outdated`), before any column is read. Anything that is none of 1 to 4 is `template_version`.
 */
function checkVersion(ws: ExcelJS.Worksheet): TemplateVersion {
  const read = readCell(ws.getCell('B1').value);
  const version = read.kind === 'number' ? read.value : read.kind === 'text' ? Number(read.text) : NaN;
  if (version === 1 || version === 2 || version === 3) {
    throw new ImportFileError('template_outdated', `This file uses template version ${version}. ${OUTDATED_HINT}`);
  }
  if (version !== CURRENT_VERSION) {
    throw new ImportFileError('template_version', `This template version is not supported (expected ${CURRENT_VERSION}).`);
  }
  return CURRENT_VERSION;
}

/** Reads the three sheets of a version 4 workbook into raw cells, by column key. Rows whose mapped cells are all blank are skipped. */
export async function readWorkbook(bytes: Uint8Array): Promise<RawWorkbook> {
  let wb: ExcelJS.Workbook;
  try {
    wb = await loadWorkbook(bytes);
  } catch {
    throw new ImportFileError('not_a_workbook', 'The file is not an .xlsx workbook.');
  }
  const sheet = (name: string): ExcelJS.Worksheet => {
    const ws = wb.getWorksheet(name);
    if (!ws) throw new ImportFileError('sheet_missing', `The sheet ${name} is missing.`);
    return ws;
  };
  const info = sheet(SHEET.info);
  const members = sheet(SHEET.members);
  const packages = sheet(SHEET.packages);
  const templateVersion = checkVersion(info);
  return {
    templateVersion,
    members: readRows(members, MEMBER_COLUMNS_V4),
    packages: readRows(packages, PACKAGE_COLUMNS),
  };
}
