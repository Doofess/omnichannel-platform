import type { Tour } from '@omni/api-contract';
import { capRange } from '@omni/client-core';
import type { ApiClient, BridgeResult } from '../../shared/bridge';

export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the tour screens touch window.desktop.api; main checks the method name against its allowlist.
// Every wrapper takes the api-client's own argument order (branch, id, body, role, mutation).
const api = () => window.desktop.api;

export const fetchTours = (...a: Args<'tours'>) => api().call('tours', ...a);
export const fetchTour = (...a: Args<'tour'>) => api().call('tour', ...a);
export const fetchTourGivers = (...a: Args<'tourGivers'>) => api().call('tourGivers', ...a);
export const bookTour = (...a: Args<'bookTour'>) => api().call('bookTour', ...a);
export const moveTour = (...a: Args<'moveTour'>) => api().call('moveTour', ...a);
export const cancelTour = (...a: Args<'cancelTour'>) => api().call('cancelTour', ...a);
export const editTourGuest = (...a: Args<'editTourGuest'>) => api().call('editTourGuest', ...a);
export const markTour = (...a: Args<'markTour'>) => api().call('markTour', ...a);
export const preparedTourWhatsapp = (...a: Args<'preparedTourWhatsapp'>) => api().call('preparedTourWhatsapp', ...a);

const byStart = (a: Tour, b: Tour) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The tours of a period. A long period goes in requests inside the server's cap (as the calendar does) and the
 * parts are joined and put in start order; each request already follows the server's cursor to its end.
 */
export async function fetchToursOver(
  branchId: string,
  role: Args<'tours'>[1],
  range: { from: string; to: string },
  giverStaffId?: string | null,
): Promise<BridgeResult<Tour[]>> {
  const parts = await Promise.all(
    capRange(range).map((r) => fetchTours(branchId, role, { ...r, ...(giverStaffId ? { giver_staff_id: giverStaffId } : {}) })),
  );
  const failed = parts.find((p) => !p.ok);
  if (failed && !failed.ok) return failed;
  const byId = new Map(parts.flatMap((p) => (p.ok ? p.data : [])).map((x) => [x.id, x]));
  return { ok: true, data: [...byId.values()].sort(byStart) };
}
