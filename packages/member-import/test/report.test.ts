import type ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { importShortCode } from '@omni/api-contract';
import { CODE_TEXT, FIELD_LABELS, REPORT_SHEETS, reasonText } from '../src/report-text.js';
import { writeReport } from '../src/report.js';
import { validateWorkbook } from '../src/validate.js';
import { loadWorkbook } from '../src/xlsx-io.js';
import { ctx, member, memberV2, pkg, raw, staff } from './support/raw.js';

const DIGEST = 'abcd' + '0123456789'.repeat(5) + '0123456789abcdef'.slice(0, 6) + '1234';
const BATCH = '11111111-1111-4111-8111-111111111111';

async function build() {
  const validation = validateWorkbook(
    raw(
      [
        member({ client_id: '01236', full_name: 'מנוי בדיקה ב', phone: '0500000002', consultant_no: 20 }),
        member({ client_id: '01237', full_name: 'מנוי בדיקה ג', phone: '0500000003', active: 'לא פעיל', membership_expires_on: '31/01/2027' }),
        member({ client_id: '01234', full_name: 'מנוי בדיקה ד', phone: '12345' }),
      ],
      [pkg({ client_id: '01236' }), pkg({ client_id: '01236', kind: 'ייעוץ', size: 3, level: undefined, remaining: 2 }), pkg({ client_id: '1234' })],
    ),
    ctx(),
  );
  const bytes = await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff });
  const wb = await loadWorkbook(bytes);
  return { wb, validation };
}

const rowValues = (ws: ExcelJS.Worksheet, row: number, n: number): unknown[] =>
  Array.from({ length: n }, (_, i) => ws.getCell(row, i + 1).value);

const allRows = (ws: ExcelJS.Worksheet, n: number): unknown[][] =>
  Array.from({ length: ws.rowCount }, (_, i) => rowValues(ws, i + 1, n));

describe('report text', () => {
  it('has_text_for_every_field_and_code', () => {
    for (const label of Object.values(FIELD_LABELS)) expect(label).not.toBe('');
    for (const text of Object.values(CODE_TEXT)) expect(text).not.toBe('');
    expect(CODE_TEXT.not_listed).toBe('לא מופיע במחירון');
    expect(FIELD_LABELS.packages).toBe('חבילות');
  });

  it('the report text names שייך לעובד', () => {
    expect(CODE_TEXT.staff_phone).toBe('שייך לעובד');
    expect(reasonText([{ field: 'phone_e164', code: 'staff_phone' }])).toBe('טלפון נייד: שייך לעובד');
  });

  it('report text names מגדר: חסר', () => {
    expect(reasonText([{ field: 'gender', code: 'missing' }])).toBe('מגדר: חסר');
    expect(reasonText([{ field: 'birth_date', code: 'invalid' }])).toBe('תאריך לידה: ערך לא תקין');
    expect(reasonText([{ field: 'email', code: 'malformed' }])).toBe('אימייל: בפורמט שגוי');
  });

  it('a_member_without_gender_or_birth_date_is_listed_as_excluded', async () => {
    const validation = validateWorkbook(raw([member({ gender: undefined, birth_date: undefined })], []), ctx());
    const wb = await loadWorkbook(await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff }));
    expect(allRows(wb.getWorksheet('לא ייובאו')!, 5)).toContainEqual([
      'חברים', 3, '01234', 'מנוי בדיקה א', 'מגדר: חסר; תאריך לידה: חסר',
    ]);
  });

  it('a_reason_reads_label_colon_text_joined_with_semicolons', () => {
    expect(
      reasonText([
        { field: 'phone_e164', code: 'invalid' },
        { field: 'level', code: 'not_listed' },
      ]),
    ).toBe('טלפון נייד: ערך לא תקין; רמה: לא מופיע במחירון');
  });
});

describe('writeReport', () => {
  it('the_report_has_the_five_named_sheets', async () => {
    const { wb } = await build();
    expect(wb.worksheets.map((w) => w.name)).toEqual(Object.values(REPORT_SHEETS));
    expect(Object.values(REPORT_SHEETS)).toEqual(['סיכום', 'לא ייובאו', 'ייובאו', 'מיפוי עובדים', 'מחירים']);
  });

  it('the_report_names_excluded_members_with_hebrew_reasons', async () => {
    const { wb } = await build();
    const ws = wb.getWorksheet('לא ייובאו')!;
    expect(rowValues(ws, 1, 5)).toEqual(['גיליון', 'שורה', 'מספר לקוח', 'שם מלא', 'סיבות']);
    expect(allRows(ws, 5)).toContainEqual(['חברים', 5, '01234', 'מנוי בדיקה ד', 'טלפון נייד: ערך לא תקין']);
    expect(allRows(ws, 5)).toContainEqual(['חבילות', 5, '1234', null, 'מספר לקוח: לא נמצא']);
  });

  it('the_summary_carries_counts_orphans_the_full_digest_and_the_short_code', async () => {
    const { wb } = await build();
    const rows = allRows(wb.getWorksheet('סיכום')!, 2);
    expect(rows).toEqual([
      ['מזהה ייבוא', BATCH],
      ['תאריך המעבר', '30/11/2026'],
      ['מנויים לייבוא', 2],
      ['מנויים שלא ייובאו', 1],
      ['חבילות לייבוא', 2],
      ['שורות חבילה שלא ייובאו', 1],
      ['שורות חבילה ללא מנוי', 1],
      ['קוד בדיקה', importShortCode(DIGEST)],
      ['חתימה מלאה', DIGEST],
    ]);
  });

  it('the_included_sheet_lists_members_with_their_totals', async () => {
    const { wb } = await build();
    const ws = wb.getWorksheet('ייובאו')!;
    expect(rowValues(ws, 1, 11)).toEqual([
      'שורה', 'מספר לקוח', 'שם מלא', 'טלפון נייד', 'סטטוס מנוי', 'תוקף מנוי', 'מאמן', 'יועץ', 'בן/בת זוג – מספר לקוח', 'חבילות', 'אימונים שנותרו',
    ]);
    expect(rowValues(ws, 2, 11)).toEqual([3, '01236', 'מנוי בדיקה ב', '+972500000002', 'פעיל', null, 'מאמן בדיקה', 'יועץ בדיקה', null, 2, 7]);
    expect(rowValues(ws, 3, 11)).toEqual([4, '01237', 'מנוי בדיקה ג', '+972500000003', 'לא פעיל', '31/01/2027', 'מאמן בדיקה', null, null, 0, 0]);
  });

  it('the included sheet shows gender, birth date and email', async () => {
    const validation = validateWorkbook(
      raw([member({ client_id: '01236', phone: '0500000002', gender: 'נקבה', birth_date: '03/02/1985', email: 'dana@example.com' })], []),
      ctx(),
    );
    const wb = await loadWorkbook(await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff }));
    const ws = wb.getWorksheet('ייובאו')!;
    expect(rowValues(ws, 1, 14).slice(11)).toEqual(['מגדר', 'תאריך לידה', 'אימייל']);
    expect(rowValues(ws, 2, 14).slice(11)).toEqual(['נקבה', '1985-02-03', 'dana@example.com']);
  });

  it('gender is shown by its Hebrew word', async () => {
    const words: [string, string][] = [['זכר', 'זכר'], ['נקבה', 'נקבה'], ['אחר', 'אחר'], ['לא לציין', 'לא לציין'], ['female', 'נקבה'], ['prefer_not_to_say', 'לא לציין']];
    const validation = validateWorkbook(
      raw(words.map(([g], i) => member({ client_id: `0130${i}`, phone: `050000010${i}`, gender: g })), []),
      ctx(),
    );
    const wb = await loadWorkbook(await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff }));
    const ws = wb.getWorksheet('ייובאו')!;
    words.forEach(([, shown], i) => expect(ws.getCell(i + 2, 12).value).toBe(shown));
  });

  it('a member without an email has an empty cell', async () => {
    const validation = validateWorkbook(raw([member({ email: undefined })], []), ctx());
    const wb = await loadWorkbook(await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff }));
    const ws = wb.getWorksheet('ייובאו')!;
    expect(ws.getCell(2, 12).value).toBe('זכר');
    expect(ws.getCell(2, 14).value).toBeNull();
  });

  it('a_v2_member_shows_the_hebrew_name_first_and_the_english_one_when_there_is_no_hebrew', async () => {
    const validation = validateWorkbook(
      raw(
        [
          memberV2({ client_id: '01236', name_he: 'דנה לוי', name_en: 'Dana Levi', phone: '0500000002' }),
          memberV2({ client_id: '01237', name_he: undefined, name_en: 'Ron Cohen', phone: '0500000003' }),
          memberV2({ client_id: '01238', name_he: undefined, name_en: undefined, phone: '0500000004' }),
        ],
        [],
      ),
      ctx(),
    );
    const wb = await loadWorkbook(await writeReport({ batchId: BATCH, digestHex: DIGEST, cutover: '2026-11-30', validation, staff }));
    const included = wb.getWorksheet('ייובאו')!;
    expect(rowValues(included, 2, 3)).toEqual([3, '01236', 'דנה לוי']);
    expect(rowValues(included, 3, 3)).toEqual([4, '01237', 'Ron Cohen']);
    expect(allRows(wb.getWorksheet('לא ייובאו')!, 5)).toContainEqual(['חברים', 5, '01238', null, 'שם פרטי ושם משפחה: חסר']);
  });

  it('staff_mapping_reads_serial_name_and_role', async () => {
    const { wb } = await build();
    const ws = wb.getWorksheet('מיפוי עובדים')!;
    expect(rowValues(ws, 1, 3)).toEqual(['מספר עובד', 'שם', 'תפקיד']);
    expect(rowValues(ws, 2, 3)).toEqual([12, 'מאמן בדיקה', 'מאמן']);
    expect(rowValues(ws, 3, 3)).toEqual([20, 'יועץ בדיקה', 'יועץ']);
  });

  it('the_prices_sheet_lists_the_snapshot_in_shekels', async () => {
    const { wb } = await build();
    const ws = wb.getWorksheet('מחירים')!;
    expect(rowValues(ws, 1, 4)).toEqual(['סוג', 'גודל', 'רמה', 'מחיר ₪']);
    expect(rowValues(ws, 2, 4)).toEqual(['אישי', 12, 2, 2100]);
  });

  it('every_report_sheet_is_rtl', async () => {
    const { wb } = await build();
    for (const ws of wb.worksheets) expect(ws.views[0]).toMatchObject({ rightToLeft: true });
  });
});
