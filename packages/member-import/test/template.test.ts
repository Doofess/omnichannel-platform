import type ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { loadWorkbook } from '../src/xlsx-io.js';
import { readWorkbook } from '../src/reader.js';
import { writeTemplate } from '../src/template.js';
import { PACKAGE_COLUMNS, SHEET, TEMPLATE_DATA_ROWS } from '../src/template-v1.js';
import { MEMBER_COLUMNS_V4 as MEMBER_COLUMNS } from '../src/template-v4.js';

const load = loadWorkbook;

const rowValues = (ws: ExcelJS.Worksheet, row: number, n: number): unknown[] =>
  Array.from({ length: n }, (_, i) => ws.getCell(row, i + 1).value);

describe('template v4', () => {
  it('the_template_reads_back_as_an_empty_version_4_workbook', async () => {
    expect(await readWorkbook(await writeTemplate())).toEqual({ templateVersion: 4, members: [], packages: [] });
  });

  it('the_template_sets_rtl_frozen_views_text_formats_and_dropdowns', async () => {
    const wb = await load(await writeTemplate());
    const members = wb.getWorksheet(SHEET.members)!;
    const packages = wb.getWorksheet(SHEET.packages)!;
    for (const ws of [members, packages]) {
      expect(ws.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: 2 });
    }

    const memberCol = (key: string): number => MEMBER_COLUMNS.findIndex((c) => c.key === key) + 1;
    for (const key of ['client_id', 'phone', 'partner_client_id']) {
      expect(members.getColumn(memberCol(key)).numFmt).toBe('@');
    }
    expect(packages.getColumn(PACKAGE_COLUMNS.findIndex((c) => c.key === 'client_id') + 1).numFmt).toBe('@');

    expect(members.getCell(3, memberCol('active')).dataValidation.formulae).toEqual(['"פעיל,לא פעיל"']);
    expect(members.getCell(3, memberCol('active')).dataValidation.type).toBe('list');
    expect(members.getCell(TEMPLATE_DATA_ROWS + 2, memberCol('active')).dataValidation.formulae).toEqual([
      '"פעיל,לא פעיל"',
    ]);
    const kindCol = PACKAGE_COLUMNS.findIndex((c) => c.key === 'kind') + 1;
    expect(packages.getCell(3, kindCol).dataValidation.formulae).toEqual(['"אישי,זוגי,ייעוץ"']);

    expect(rowValues(members, 1, MEMBER_COLUMNS.length)).toEqual(MEMBER_COLUMNS.map((c) => c.label));
    expect(rowValues(members, 2, MEMBER_COLUMNS.length)).toEqual(MEMBER_COLUMNS.map((c) => c.key));
    expect(rowValues(packages, 1, PACKAGE_COLUMNS.length)).toEqual(PACKAGE_COLUMNS.map((c) => c.label));
    expect(rowValues(packages, 2, PACKAGE_COLUMNS.length)).toEqual(PACKAGE_COLUMNS.map((c) => c.key));

    const info = wb.getWorksheet(SHEET.info)!;
    expect(info.getCell('A1').value).toBe('גרסת תבנית');
    expect(info.getCell('B1').value).toBe(4);
  });

  it('writes_v4_with_four_name_columns', async () => {
    // D544: first and last in Hebrew, then first and last in English, in place of the two full-name columns
    const wb = await load(await writeTemplate());
    const members = wb.getWorksheet(SHEET.members)!;
    const keys = rowValues(members, 2, MEMBER_COLUMNS.length);
    for (const old of ['name_he', 'name_en', 'full_name']) expect(keys).not.toContain(old);
    const he = keys.indexOf('first_name_he');
    expect(he).toBeGreaterThanOrEqual(0);
    expect(keys.slice(he, he + 4)).toEqual(['first_name_he', 'last_name_he', 'first_name_en', 'last_name_en']);
    expect(rowValues(members, 1, MEMBER_COLUMNS.length).slice(he, he + 4)).toEqual([
      'שם פרטי בעברית',
      'שם משפחה בעברית',
      'שם פרטי באנגלית',
      'שם משפחה באנגלית',
    ]);
    for (let c = he + 1; c <= he + 4; c++) expect(members.getColumn(c).numFmt).toBe('@');
  });

  it('v4 writer has gender, birth_date, email after last_name_en', async () => {
    const wb = await load(await writeTemplate());
    const members = wb.getWorksheet(SHEET.members)!;
    const keys = rowValues(members, 2, MEMBER_COLUMNS.length + 1);
    const en = keys.indexOf('last_name_en');
    expect(keys.slice(en + 1, en + 4)).toEqual(['gender', 'birth_date', 'email']);
    expect(rowValues(members, 1, MEMBER_COLUMNS.length).slice(en + 1, en + 4)).toEqual(['מגדר', 'תאריך לידה', 'אימייל']);
    const col = (key: string): number => keys.indexOf(key) + 1;
    expect(members.getCell(3, col('gender')).dataValidation.type).toBe('list');
    expect(members.getCell(3, col('gender')).dataValidation.formulae).toEqual(['"זכר,נקבה,אחר,לא לציין"']);
    expect(members.getColumn(col('birth_date')).numFmt).toBe('dd/mm/yyyy');
    expect(members.getColumn(col('email')).numFmt).toBe('@');
  });

  it('two_templates_have_the_same_structure', async () => {
    const a = await load(await writeTemplate());
    const b = await load(await writeTemplate());
    expect(a.worksheets.map((w) => w.name)).toEqual(b.worksheets.map((w) => w.name));
    for (const name of [SHEET.members, SHEET.packages]) {
      const wa = a.getWorksheet(name)!;
      const wb = b.getWorksheet(name)!;
      const n = name === SHEET.members ? MEMBER_COLUMNS.length : PACKAGE_COLUMNS.length;
      expect(rowValues(wa, 1, n)).toEqual(rowValues(wb, 1, n));
      expect(rowValues(wa, 2, n)).toEqual(rowValues(wb, 2, n));
      for (let c = 1; c <= n; c++) {
        expect(wa.getColumn(c).numFmt).toEqual(wb.getColumn(c).numFmt);
        expect(wa.getCell(3, c).dataValidation).toEqual(wb.getCell(3, c).dataValidation);
      }
    }
  });
});
