import type { ActingRole } from '../calendar/api';

export type { ActingRole };
export type ActivityFilter = 'all' | 'unread' | 'requests';

// The Activity feed's only contact with window.desktop.api; main checks the method name against its allowlist.
// Reading and marking one notice, and the request calls, stay in `../inbox/api` and `../requests/api`.
const api = () => window.desktop.api;

export const fetchActivity = (branchId: string, role: ActingRole, filter: ActivityFilter, cursor?: string, limit = 30) =>
  api().call('activity', branchId, role, { filter, limit: String(limit), ...(cursor ? { cursor } : {}) });
