import type { defaultRole } from '@omni/client-core';
import type { BridgeResult } from '../../shared/bridge';

export type { BridgeResult };

/** The acting roles of the API client (a staff role in this app). */
export type ActingRole = NonNullable<ReturnType<typeof defaultRole>>;

export type CalendarQuery = { from: string; to: string; provider_staff_id?: string };

// The single place the calendar touches window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const fetchCalendar = (branchId: string, role: ActingRole, q: CalendarQuery) =>
  api().call('calendar', branchId, role, q);
export const fetchAppointment = (branchId: string, id: string, role: ActingRole) =>
  api().call('appointment', branchId, id, role);
export const fetchProviders = (branchId: string, role: ActingRole) => api().call('providers', branchId, role);
export const fetchObservances = (from: string, to: string) => api().call('observances', from, to);
/** The caller's own staff card: its `staff_id` is the provider a trainer or consultant sees by default. */
export const fetchMyCard = (branchId: string, role: ActingRole) => api().call('myCard', branchId, role);
