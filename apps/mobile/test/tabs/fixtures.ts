import { baseMe } from '../screens/helpers';
import { PILOT_BRANCH } from '../screens/mocks';

export const memberMe = {
  ...baseMe,
  form_of_address: 'prefer_not_to_say',
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: [], staff_step_up_required: false }],
};

/** A member who is also a trainer; trainers must step up before acting. */
export const memberTrainerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['trainer'], staff_step_up_required: true }],
};

export const note = (id: string, createdAt: string, readAt: string | null = null) => ({
  id,
  kind: 'appointment',
  title: `title-${id}`,
  body: `body-${id}`,
  target: { kind: 'appointment', id: `appt-${id}` },
  created_at: createdAt,
  read_at: readAt,
});

export const page = (data: unknown[], next: string | null = null) => ({
  data,
  page: { next_cursor: next, has_more: next !== null, as_of: '2026-10-22T08:00:00Z' },
  request_id: 'r1',
});
