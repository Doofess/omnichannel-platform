/**
 * Member import template, version 1 (spec §1): its Members sheet has one `full_name` column. The reader refuses a version 1
 * file (`template_outdated`, `reader.ts`). Row 1 holds the Hebrew labels, row 2 the keys, data starts at row 3. The sheet
 * names, the Packages sheet and the other member columns defined here are what versions 2 to 4 build on (`template-v2.ts`,
 * `template-v3.ts`, and `template-v4.ts`, the only version the writer produces and the reader reads).
 */

export const SHEET = { info: 'מידע', members: 'חברים', packages: 'חבילות' } as const;

/** A1 of the info sheet; the version number sits in B1. */
export const INFO_LABEL = 'גרסת תבנית';

export const DATA_FIRST_ROW = 3;
/** Rows the template pre-formats (formats and dropdowns). */
export const TEMPLATE_DATA_ROWS = 3000;

export interface Column {
  key: string;
  label: string;
  kind: 'text' | 'date' | 'number' | 'list';
  list?: readonly string[];
}

export const DATE_FORMAT = 'dd/mm/yyyy';

export const MEMBER_COLUMNS: readonly Column[] = [
  { key: 'client_id', label: 'מספר לקוח', kind: 'text' },
  { key: 'full_name', label: 'שם מלא', kind: 'text' },
  { key: 'phone', label: 'טלפון נייד', kind: 'text' },
  { key: 'active', label: 'סטטוס מנוי', kind: 'list', list: ['פעיל', 'לא פעיל'] },
  { key: 'membership_expires_on', label: 'תוקף מנוי', kind: 'date' },
  { key: 'trainer_no', label: 'מאמן – מספר עובד', kind: 'number' },
  { key: 'consultant_no', label: 'יועץ – מספר עובד', kind: 'number' },
  { key: 'partner_client_id', label: 'בן/בת זוג – מספר לקוח', kind: 'text' },
];

export const PACKAGE_COLUMNS: readonly Column[] = [
  { key: 'client_id', label: 'מספר לקוח', kind: 'text' },
  { key: 'kind', label: 'סוג', kind: 'list', list: ['אישי', 'זוגי', 'ייעוץ'] },
  { key: 'size', label: 'גודל', kind: 'number' },
  { key: 'level', label: 'רמה', kind: 'text' },
  { key: 'sold_on', label: 'תאריך מכירה', kind: 'date' },
  { key: 'expires_on', label: 'תוקף', kind: 'date' },
  { key: 'remaining', label: 'נותרו', kind: 'number' },
  { key: 'partner_remaining', label: 'נותרו לבן/בת הזוג', kind: 'number' },
  { key: 'session_price', label: 'מחיר לפגישה ₪', kind: 'number' },
];
