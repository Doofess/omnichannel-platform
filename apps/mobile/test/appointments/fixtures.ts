import { memberMe } from '../tabs/fixtures';
import { PILOT_BRANCH } from '../screens/mocks';

export const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

export const memberWithId = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', member_id: MEMBER_ID, staff_roles: [] }],
};

export const memberTrainerWithId = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', member_id: MEMBER_ID, staff_roles: ['trainer'] }],
};

export const appt = (id: string, startsAt: string, over: Record<string, unknown> = {}) => ({
  id,
  branch_id: PILOT_BRANCH,
  member: { id: MEMBER_ID, display_name: 'Dana' },
  couple_id: null,
  partner_member_id: null,
  partner_display_name: null,
  provider: { staff_id: 's1', display_name: 'Noa', kind: 'trainer' },
  type: { id: 't1', name_he: 'אימון אישי', name_en: 'Personal session', color: '#3B82F6' },
  colour: { key: 'blue' as const, source: 'default' as const },
  starts_at: startsAt,
  ends_at: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  duration_minutes: 60,
  status: 'confirmed',
  version: 1,
  history: false,
  unfunded_legacy: false,
  allowed_actions: [],
  ...over,
});

export const apptPage = (data: unknown[], next: string | null = null) => ({
  data,
  page: { next_cursor: next, has_more: next !== null, as_of: '2026-10-25T08:00:00Z' },
  request_id: 'r1',
});

export const memberRecord = (over: Record<string, unknown> = {}) => ({
  id: MEMBER_ID,
  branch_id: PILOT_BRANCH,
  display_name: 'Dana',
  form_of_address: null,
  phone_e164: '+972500000001',
  active: true,
  membership_expires_on: null,
  membership_current: true,
  bookable: true,
  admission_state: 'admitted',
  assigned_trainer: { staff_id: 's1', display_name: 'Noa' },
  credit: { available: 3, expired_unused: 0, override_consumptions: 0 },
  couples_credit: null,
  counselling_credit: null,
  assigned_consultant: null,
  couple_id: null,
  partner: null,
  open_couple_request: null,
  version: 1,
  ...over,
});
