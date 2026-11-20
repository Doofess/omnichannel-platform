/** One regular opening window; weekday 0 is Sunday, times are local 'HH:MM' (Asia/Jerusalem). */
export type HoursRow = { weekday: number; start: string; end: string };

/** What `branch-setup` creates: the organization, its first branch and that branch's regular hours. */
export type SetupSpec = {
  orgId: string;
  orgName: string;
  branchId: string;
  nameHe: string;
  nameEn: string;
  whatsapp: string;
  timezone: 'Asia/Jerusalem';
  addressHe: string;
  addressEn: string;
  hours: readonly HoursRow[];
  /** D448: the details are made up, so a run must not print what the record it compares with holds (see `runSetup`). */
  madeUp?: boolean;
};

/**
 * The pilot branch (D368). The ids are fixed so every environment gets the same PILOT_BRANCH_ID and a re-run finds
 * what an earlier run created. Values are user-supplied (docs/BRANCH_INFORMATION.md); the Hebrew was approved
 * on 2026-11-07.
 */
export const LANDMARK: SetupSpec = {
  orgId: '4a2a17fc-a4fd-4c79-81e4-c98a60300146',
  orgName: "Gold's Gym",
  branchId: '58f26f81-aa11-4fc0-86d5-c71b0c313e2c',
  nameHe: "גולד'ס ג'ים לנדמרק",
  nameEn: "Gold's Gym Landmark",
  whatsapp: '+972547109495',
  timezone: 'Asia/Jerusalem',
  addressHe: 'רחוב הארבעה 13, תל אביב-יפו',
  addressEn: "HaArba'a St 13, Tel Aviv-Yafo",
  hours: [
    ...[0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: '06:00', end: '23:00' })),
    { weekday: 5, start: '07:00', end: '17:00' },
    { weekday: 6, start: '08:00', end: '13:00' },
    { weekday: 6, start: '17:00', end: '22:00' },
  ],
};

/**
 * The made-up details of the pilot organization and branch for the staging database (D448, issue 132), which the
 * public API can read: the same ids and opening hours as LANDMARK, a name, address and WhatsApp number that belong to
 * nobody (+1 202 555 01xx is the range kept for fiction, so the button opens a chat with no one). `chooseSpec` picks it
 * by the Supabase project ref of the connection URL.
 */
export const STAGING: SetupSpec = {
  ...LANDMARK,
  orgName: 'Example Gym',
  nameHe: 'סניף לדוגמה',
  nameEn: 'Example Branch',
  whatsapp: '+12025550123',
  addressHe: 'רחוב הדוגמה 1, עיר לדוגמה',
  addressEn: '1 Example Street, Example City',
  madeUp: true,
};
