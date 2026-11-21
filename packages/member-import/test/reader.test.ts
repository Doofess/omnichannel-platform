import { describe, expect, it } from 'vitest';
import { readCurrentWorkbook, readWorkbook } from '../src/reader.js';
import { MEMBER_COLUMNS, SHEET } from '../src/template-v1.js';
import { MEMBER_COLUMNS_V2 } from '../src/template-v2.js';
import { MEMBER_COLUMNS_V3 } from '../src/template-v3.js';
import { buildWorkbook, syntheticMobile } from './support/workbook.js';

const col = (key: string): number => MEMBER_COLUMNS.findIndex((c) => c.key === key) + 1;
const col2 = (key: string): number => MEMBER_COLUMNS_V2.findIndex((c) => c.key === key) + 1;
const col3 = (key: string): number => MEMBER_COLUMNS_V3.findIndex((c) => c.key === key) + 1;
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

  it('accepts_v1_v2_and_v3', async () => {
    const v1 = await readWorkbook(await buildWorkbook([member(1)], [], { version: 1 }));
    expect(v1.templateVersion).toBe(1);
    expect(v1.members[0]!.cells.full_name).toEqual({ kind: 'text', text: 'מנוי בדיקה 1' });
    expect(v1.members[0]!.cells.name_he).toBeUndefined();

    const v2 = await readWorkbook(
      await buildWorkbook([{ client_id: '1001', name_he: 'דנה לוי', name_en: 'Dana Levi', phone: syntheticMobile(1).local, active: 'פעיל' }], [], {
        version: 2,
      }),
    );
    expect(v2.templateVersion).toBe(2);
    expect(v2.members[0]!.cells.name_he).toEqual({ kind: 'text', text: 'דנה לוי' });
    expect(v2.members[0]!.cells.name_en).toEqual({ kind: 'text', text: 'Dana Levi' });
    expect(v2.members[0]!.cells.full_name).toBeUndefined();
    expect(v2.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
  });

  it('a_v3_file_reads_with_gender_birth_date_and_email', async () => {
    const bytes = await buildWorkbook(
      [{ client_id: '1001', name_he: 'דנה לוי', gender: 'נקבה', birth_date: '15/05/1990', email: 'dana@example.com', phone: syntheticMobile(1).local, active: 'פעיל' }],
      [],
      { version: 3 },
    );
    const v3 = await readWorkbook(bytes);
    expect(v3.templateVersion).toBe(3);
    expect(v3.members[0]!.cells.gender).toEqual({ kind: 'text', text: 'נקבה' });
    expect(v3.members[0]!.cells.birth_date).toEqual({ kind: 'text', text: '15/05/1990' });
    expect(v3.members[0]!.cells.email).toEqual({ kind: 'text', text: 'dana@example.com' });
    expect(v3.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
  });

  it('a_v1_or_v2_file_has_no_gender_birth_date_or_email_cells', async () => {
    const v1 = await readWorkbook(await buildWorkbook([member(1)], [], { version: 1 }));
    const v2 = await readWorkbook(
      await buildWorkbook([{ client_id: '1001', name_he: 'דנה', phone: syntheticMobile(1).local, active: 'פעיל' }], [], { version: 2 }),
    );
    for (const read of [v1, v2]) {
      expect(read.members[0]!.cells.gender).toBeUndefined();
      expect(read.members[0]!.cells.birth_date).toBeUndefined();
      expect(read.members[0]!.cells.email).toBeUndefined();
    }
  });

  it('a_v3_file_without_one_of_the_three_new_columns_is_refused', async () => {
    for (const key of ['gender', 'birth_date', 'email']) {
      const bytes = await buildWorkbook([], [], {
        version: 3,
        edit: (wb) => {
          const ws = wb.getWorksheet(SHEET.members)!;
          ws.getCell(2, col3(key)).value = null;
          ws.getCell(1, col3(key)).value = null;
        },
      });
      await expect(readWorkbook(bytes), key).rejects.toMatchObject({ code: 'header_mismatch' });
    }
  });

  it('a_v3_label_that_does_not_match_its_key_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      version: 3,
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(1, col3('gender')).value = 'אימייל';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('a_v2_file_with_a_v3_column_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      version: 2,
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        ws.getCell(2, MEMBER_COLUMNS_V2.length + 1).value = 'gender';
        ws.getCell(1, MEMBER_COLUMNS_V2.length + 1).value = 'מגדר';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('rejects_v4_and_v0', async () => {
    const bytes = await buildWorkbook([], [], { version: 4 });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'template_version' });
    const zero = await buildWorkbook([], [], { version: 0 });
    await expect(readWorkbook(zero)).rejects.toMatchObject({ code: 'template_version' });
  });

  it('a_v2_file_that_still_has_full_name_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      version: 2,
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        // A version 2 file whose name_en column was turned back into the old full_name column.
        ws.getCell(2, col2('name_en')).value = 'full_name';
        ws.getCell(1, col2('name_en')).value = 'שם מלא';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('a_v2_file_without_one_of_the_two_name_columns_is_refused', async () => {
    for (const key of ['name_he', 'name_en']) {
      const bytes = await buildWorkbook([], [], {
        version: 2,
        edit: (wb) => {
          const ws = wb.getWorksheet(SHEET.members)!;
          ws.getCell(2, col2(key)).value = null;
          ws.getCell(1, col2(key)).value = null;
        },
      });
      await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
    }
  });

  it('a_v1_file_with_the_v2_name_columns_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      version: 1,
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        ws.getCell(2, MEMBER_COLUMNS.length + 1).value = 'name_he';
        ws.getCell(1, MEMBER_COLUMNS.length + 1).value = 'שם מלא בעברית';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('a_v2_label_that_does_not_match_its_key_is_refused', async () => {
    const bytes = await buildWorkbook([], [], {
      version: 2,
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(1, col2('name_he')).value = 'שם מלא באנגלית';
      },
    });
    await expect(readWorkbook(bytes)).rejects.toMatchObject({ code: 'header_mismatch' });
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
        wb.getWorksheet(SHEET.members)!.getCell(2, MEMBER_COLUMNS.length + 1).value = 'shoe_size';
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
        ws.getCell(2, col('phone')).value = 'full_name';
        ws.getCell(1, col('phone')).value = ws.getCell(1, col('full_name')).value;
      },
    });
    await expect(readWorkbook(duplicate)).rejects.toMatchObject({ code: 'header_mismatch' });
  });

  it('matches_columns_by_their_row_2_key_in_any_order', async () => {
    const bytes = await buildWorkbook([member(1), member(2)], [], {
      edit: (wb) => {
        const ws = wb.getWorksheet(SHEET.members)!;
        for (let r = 1; r <= 4; r++) {
          const a = ws.getCell(r, col('full_name')).value;
          ws.getCell(r, col('full_name')).value = ws.getCell(r, col('phone')).value;
          ws.getCell(r, col('phone')).value = a;
        }
      },
    });
    const wb = await readWorkbook(bytes);
    expect(wb.members.map((r) => r.rowNumber)).toEqual([3, 4]);
    expect(wb.members[0]!.cells.full_name).toEqual({ kind: 'text', text: 'מנוי בדיקה 1' });
    expect(wb.members[0]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(1).local });
    expect(wb.members[1]!.cells.phone).toEqual({ kind: 'text', text: syntheticMobile(2).local });
  });

  it('skips_preformatted_blank_rows', async () => {
    const bytes = await buildWorkbook([member(1)], [], {
      edit: (wb) => {
        wb.getWorksheet(SHEET.members)!.getCell(9, col('full_name')).value = '  ';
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
    expect(members[0]!.cells.full_name).toEqual({ kind: 'text', text: 'מנוי בדיקה א' });
    expect(members[0]!.cells.client_id).toEqual({ kind: 'text', text: '01234' });
    expect(members[0]!.cells.phone).toEqual({ kind: 'text', text: '0500001234' });
  });

  it('strips_bidi_marks_and_nbsp', async () => {
    const bytes = await buildWorkbook([member(1, { active: '‏פעיל‏' })], [], {
      edit: (wb) => {
        const cell = wb.getWorksheet(SHEET.members)!.getCell(1, col('full_name'));
        cell.value = `${String(cell.value)} `;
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

describe('readCurrentWorkbook', () => {
  it('refuses_a_v1_and_a_v2_file_as_outdated', async () => {
    // D468: gender is required in every row and only version 3 has the column, so an older file is refused once, as a file.
    for (const version of [1, 2]) {
      const bytes = await buildWorkbook([], [], { version });
      await expect(readCurrentWorkbook(bytes), `v${version}`).rejects.toMatchObject({
        name: 'ImportFileError',
        code: 'template_outdated',
      });
    }
  });

  it('reads_a_v3_file', async () => {
    const read = await readCurrentWorkbook(await buildWorkbook([], [], { version: 3 }));
    expect(read.templateVersion).toBe(3);
  });

  it('keeps_the_other_file_errors', async () => {
    await expect(readCurrentWorkbook(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'not_a_workbook' });
    await expect(readCurrentWorkbook(await buildWorkbook([], [], { version: 4 }))).rejects.toMatchObject({
      code: 'template_version',
    });
  });
});
