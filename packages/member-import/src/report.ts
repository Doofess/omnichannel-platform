import ExcelJS from 'exceljs';
import { importShortCode, nameIn } from '@omni/api-contract';
import {
  ACTIVITY_TEXT,
  EXCLUDED_COLUMNS,
  INCLUDED_COLUMNS,
  KIND_TEXT,
  PRICE_COLUMNS,
  REPORT_SHEETS,
  SHEET_TEXT,
  STAFF_COLUMNS,
  STAFF_ROLE,
  SUMMARY_LABELS,
  genderWord,
  reasonText,
} from './report-text.js';
import type { StaffEntry, Validation } from './validate.js';
import { saveWorkbook } from './xlsx-io.js';

export interface ReportInput {
  batchId: string;
  digestHex: string;
  /** YYYY-MM-DD. */
  cutover: string;
  validation: Validation;
  staff: StaffEntry[];
}

/** YYYY-MM-DD to DD/MM/YYYY, the template's date format. */
const showDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function sheet(wb: ExcelJS.Workbook, name: string, header: readonly string[] | null, widths: number[]): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, ...(header ? { state: 'frozen' as const, ySplit: 1 } : {}) }] });
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  if (header) {
    ws.addRow([...header]);
    ws.getRow(1).font = { bold: true };
  }
  return ws;
}

/**
 * The named report the manager reads before approving (D355). It holds names and phones, so the caller writes it
 * outside the git work tree. Every sheet is right-to-left.
 */
export async function writeReport(input: ReportInput): Promise<Buffer> {
  const { validation: v } = input;
  const wb = new ExcelJS.Workbook();

  const excludedMembers = v.excluded.filter((e) => e.sheet === 'members').length;
  const excludedPackages = v.excluded.filter((e) => e.sheet === 'packages').length;

  const summary = sheet(wb, REPORT_SHEETS.summary, null, [28, 70]);
  summary.addRows([
    [SUMMARY_LABELS.batch, input.batchId],
    [SUMMARY_LABELS.cutover, showDate(input.cutover)],
    [SUMMARY_LABELS.includedMembers, v.members.length],
    [SUMMARY_LABELS.excludedMembers, excludedMembers],
    [SUMMARY_LABELS.includedPackages, v.packages.length],
    [SUMMARY_LABELS.excludedPackages, excludedPackages],
    [SUMMARY_LABELS.orphanPackages, v.orphanPackageRows.length],
    [SUMMARY_LABELS.shortCode, importShortCode(input.digestHex)],
    [SUMMARY_LABELS.digest, input.digestHex],
  ]);
  summary.getColumn(1).font = { bold: true };

  const excluded = sheet(wb, REPORT_SHEETS.excluded, EXCLUDED_COLUMNS, [12, 8, 14, 24, 70]);
  for (const e of v.excluded) {
    excluded.addRow([SHEET_TEXT[e.sheet], e.rowNumber, e.clientId, e.fullName, reasonText(e.issues)]);
  }

  const staffName = new Map(input.staff.map((s) => [s.staffId, s.displayName]));
  const included = sheet(wb, REPORT_SHEETS.included, INCLUDED_COLUMNS, [8, 14, 24, 16, 14, 14, 20, 20, 22, 10, 16, 12, 14, 28]);
  for (const m of v.members) {
    let count = 0;
    let left = 0;
    for (const p of v.packages) {
      if (p.clientId === m.clientId) {
        count += 1;
        left += p.remaining;
      } else if (p.partnerClientId === m.clientId) {
        count += 1;
        left += p.partnerRemaining ?? 0;
      }
    }
    included.addRow([
      m.rowNumber,
      m.clientId,
      nameIn(m.nameHe, m.nameEn, 'he'),
      m.phone,
      m.active ? ACTIVITY_TEXT.active : ACTIVITY_TEXT.inactive,
      m.membershipExpiresOn === null ? null : showDate(m.membershipExpiresOn),
      m.trainerStaffId === null ? null : (staffName.get(m.trainerStaffId) ?? m.trainerNo),
      m.consultantStaffId === null ? null : (staffName.get(m.consultantStaffId) ?? m.consultantNo),
      m.partnerClientId,
      count,
      left,
      m.gender === null ? null : genderWord(m.gender),
      m.birthDate,
      m.email,
    ]);
  }

  const staff = sheet(wb, REPORT_SHEETS.staff, STAFF_COLUMNS, [14, 28, 12]);
  for (const kind of ['trainer', 'consultant'] as const) {
    const serials = Object.keys(v.staffMappings[kind]).sort((a, b) => Number(a) - Number(b));
    for (const serial of serials) {
      staff.addRow([Number(serial), staffName.get(v.staffMappings[kind][serial]!) ?? null, STAFF_ROLE[kind]]);
    }
  }

  const prices = sheet(wb, REPORT_SHEETS.prices, PRICE_COLUMNS, [10, 10, 10, 14]);
  const snapshot = [...v.priceSnapshot].sort((a, b) => a.kind.localeCompare(b.kind) || a.size - b.size || a.level - b.level);
  for (const p of snapshot) prices.addRow([KIND_TEXT[p.kind], p.size, p.level, p.priceMinor / 100]);

  return saveWorkbook(wb);
}
