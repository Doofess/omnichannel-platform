import { describe, expect, it } from 'vitest';
import { OUTDATED_HINT, readWorkbook } from '../src/reader.js';
import { SHEET } from '../src/template-v1.js';
import { MEMBER_COLUMNS_V4 } from '../src/template-v4.js';
import { buildWorkbook, syntheticMobile } from './support/workbook.js';

const col = (key: string): number => MEMBER_COLUMNS_V4.findIndex((c) => c.key === key) + 1;
const member = (n: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  client_id: String(1000 + n),
  full_name: `מנוי בדיקה ${n}`,
  phone: syntheticMobile(n).local,
  active: 'פעיל',
  ...extra,
});

describe('readWorkbook', () => {
  it('refuses_bytes_that_are_not_a_workbook', async () => {
    await expect(readWorkbook(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'not_a_workbook' });
    await expect(readWorkbook(new TextEncoder().encode('a,b,c\n1,2,3\n'))).rejects.toMatchObject({
      code: 'not_a_workbook',
    });
  });

  it('refuses_a_missing_sheet', async () => {
    const bytes = await buildWorkbook([], [], { edit: (wb) => wb.removeWorksheet(SHEET.packages) });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'sheet_missing' });
  });

  it('reads_the_current_template', async () => {
    const read = await readWorkbook(await buildWorkbook([member(1)], []));
    expect(read.templateVersion).toBe(4);
    expect(read.members[0]!.cells.first_name_he).toEqual({ kind: 'text', text: 'מנוי' });
    expect(read.members[0]!.cells.last_name_he).toEqual({ kind: 'text', text: 'בדיקה 1' });
    expect(read.members[0]!.cells.full_name).toBeUndefined();
    expect(read.members[0]!.cells.name_he).toBeUndefined();
    expect(read.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
  });

  it('reads_v4', async () => {
    // D544: four name columns, first and last in each language; a two-word first name stays whole in its cell.
    const bytes = await buildWorkbook(
      [
        {
          client_id: '1001',
          first_name_he: 'אנה מריה',
          last_name_he: 'כהן',
          first_name_en: 'Anna Maria',
          last_name_en: 'Cohen',
          phone: syntheticMobile(1).local,
          active: 'פעיל',
        },
      ],
      [],
    );
    const v4 = await readWorkbook(bytes);
    expect(v4.templateVersion).toBe(4);
    expect(v4.members[0]!.cells).toMatchObject({
      first_name_he: { kind: 'text', text: 'אנה מריה' },
      last_name_he: { kind: 'text', text: 'כהן' },
      first_name_en: { kind: 'text', text: 'Anna Maria' },
      last_name_en: { kind: 'text', text: 'Cohen' },
    });
    expect(Object.keys(v4.members[0]!.cells)).not.toContain('name_he');
    expect(Object.keys(v4.members[0]!.cells)).not.toContain('name_en');
  });

  it('a_v4_file_reads_with_gender_birth_date_and_email', async () => {
    const bytes = await buildWorkbook(
      [{ client_id: '1001', name_he: 'דנה לוי', gender: 'נקבה', birth_date: '15/05/1990', email: 'dana@example.com', phone: syntheticMobile(1).local, active: 'פעיל' }],
      [],
    );
    const v4 = await readWorkbook(bytes);
    expect(v4.templateVersion).toBe(4);
    expect(v4.members[0]!.cells.gender).toEqual({ kind: 'text', text: 'נקבה' });
    expect(v4.members[0]!.cells.birth_date).toEqual({ kind: 'text', text: '15/05/1990' });
    expect(v4.members[0]!.cells.email).toEqual({ kind: 'text', text: 'dana@example.com' });
    expect(v4.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
  });

  it('a_v4_file_without_one_of_its_name_or_new_columns_is_refused', async () => {
    for (const key of ['first_name_he', 'last_name_he', 'first_name_en', 'last_name_en', 'gender', 'birth_date', 'email']) {
      const bytes = await buildWorkbook([], [], {
        edit: (wb) => {
          const ws = wb.getWorksheet(SHEET.members)!;
          ws.getCell(2, col(key)).value = null;
          ws.getCell(1, col(key)).value = null;
        },
      });
      await expect(readWorkbook(bytes), key).rejects.toMatchObject({ code: 'header_mismatch' });
    }
  });

  it('a_v4_label_that_does_not_match_its_key_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(1, col('gender')).value = 'אימייל';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('rejects_v5_and_v0', async () => {
    const bytes = await buildWorkbook([], [], { version: 5 });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'template_version' });
    const zero = await buildWorkbook([], [], { version: 0 });
    await expect(readWorkbook(zero)).rejects.toMatchObject({ code: 'template_version' });
  });

  it('refuses_v1_v2_v3_as_outdated', async () => {
    // D468, D544: only version 4 has the four name columns (and gender in every row), so an older file is refused once, as a file.
    expect(OUTDATED_HINT).toBe(
      'A version 4 file is needed (first and last names in four columns, gender in every row): ' +
        'write a new template with "member-import template --out <file>" and copy the rows into it.',
    );
    for (const version of [1, 2, 3]) {
      const bytes = await buildWorkbook([], [], { version });
      await expect(readWorkbook(bytes), `v${version}`).rejects.toMatchObject({
        name: 'ImportFileError',
        code: 'template_outdated',
        message: expect.stringContaining(OUTDATED_HINT),
      });
      await expect(readWorkbook(bytes), `v${version}`).rejects.toThrow(`This file uses template version ${version}. `);
    }
  });

  it('refuses_a_label_that_does_not_match_its_key', async () => {
    const bytes = await buildWorkbook([], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(1, col('phone')).value = 'טלפון';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('refuses_an_unknown_missing_or_duplicate_key', async () => {
    const unknown = await buildWorkbook([], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(2, MEMBER_COLUMNS_V4.length + 1).value = 'shoe_size';
      },
    });
    await expect(readWorkbook(unknown)).rejects.toMatchObject({ code: 'header_mismatch' });
    const missing = await buildWorkbook([], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(2, col('phone')).value = null;
      },
    });
    await expect(readWorkbook(missing)).rejects.toMatchObject({ code: 'header_mismatch' });
    const duplicate = await buildWorkbook([], [], {
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        ws.getCell(2, col('phone')).value = 'first_name_he';
        ws.getCell(1, col('phone')).value = ws.getCell(1, col('first_name_he')).value;
      },
    });
    await expect(readWorkbook(duplicate)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('matches_columns_by_their_row_2_key_in_any_order', async () => {
    const bytes = await buildWorkbook([member(1), member(2)], [], {
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        for (let r = 1; r <= 4; r++) {
          const a = ws.getCell(r, col('first_name_he')).value;
          ws.getCell(r, col('first_name_he')).value = ws.getCell(r, col('phone')).value;
          ws.getCell(r, col('phone')).value = a;
        }
      },
    });
    const wb = await readWorkbook(bytes);
    expect(wb.members.map((r) => r.rowNumber)).toEqual([3, 4]);
    expect(wb.members[0]!.cells.first_name_he).toEqual({ kind: 'text', text: 'מנוי' });
    expect(wb.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
    expect(wb.members[1]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(2).local });
  });

  it('skips_preformatted_blank_rows', async () => {
    const bytes = await buildWorkbook([member(1)], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(9, col('first_name_he')).value = '  ';
      },
    });
    const wb = await readWorkbook(bytes);
    expect(wb.members.map((r) => r.rowNumber)).toEqual([3]);
    expect(wb.members[0]!.cells.client_id).toEqual({ kind: 'text', text: '1001' });
    expect(wb.members[0]!.cells.trainer_no).toEqual({ kind: 'blank' });
  });

  it('reads_rich_text_formula_results_and_hyperlinks_as_text', async () => {
    const bytes = await buildWorkbook(
      [
        member(1, {
          full_name: { richText: [{ text: 'מנוי ' }, { text: 'בדיקה א', font: { bold: true } }] },
          client_id: { formula: '"0"&"1234"', result: '01234' },
          phone: { text: '0500001234', hyperlink: 'tel:0500001234' },
        }),
      ],
      [],
    );
    const { members } = await readWorkbook(bytes);
    expect(members[0]!.cells.first_name_he).toEqual({ kind: 'text', text: 'מנוי בדיקה א' });
    expect(members[0]!.cells.client_id).toEqual({ kind: 'text', text: '01234' });
    expect(members[0]!.cells.phone).toEqual({ kind: 'text', text: '0500001234' });
  });

  it('strips_bidi_marks_and_nbsp', async () => {
    const bytes = await buildWorkbook([member(1, { active: '‏פעיל‏' })], [], {
      edit: (wb) => {
        const cell = wb.getWorksheet(SHEET.members)!.getCell(1, col('first_name_he'));
        cell.value = `${String(cell.value)} `;
      },
    });
    const { members } = await readWorkbook(bytes);
    expect(members[0]!.cells.active).toEqual({ kind: 'text', text: 'פעיל' });
  });

  it('reads_numbers_dates_and_error_cells_by_kind', async () => {
    const bytes = await buildWorkbook(
      [
        member(1, {
          trainer_no: 12,
          membership_expires_on: new Date(Date.UTC(2026, 1, 28)),
          consultant_no: { error: '#N/A' },
        }),
      ],
      [],
    );
    const { members } = await readWorkbook(bytes);
    expect(members[0]!.cells.trainer_no).toEqual({ kind: 'number', value: 12 });
    expect(members[0]!.cells.membership_expires_on).toEqual({ kind: 'date', date: new Date(Date.UTC(2026, 1, 28)) });
    expect(members[0]!.cells.consultant_no).toEqual({ kind: 'error' });
  });
});
