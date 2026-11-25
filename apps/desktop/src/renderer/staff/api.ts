import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the Staff screens touch window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const staffList = (...a: Args<'staffList'>) => api().call('staffList', ...a);
export const createStaff = (...a: Args<'createStaff'>) => api().call('createStaff', ...a);
export const changeStaffRoles = (...a: Args<'changeStaffRoles'>) => api().call('changeStaffRoles', ...a);
export const updateStaffNames = (...a: Args<'updateStaffNames'>) => api().call('updateStaffNames', ...a);
export const updateStaffDetails = (...a: Args<'updateStaffDetails'>) => api().call('updateStaffDetails', ...a);
export const recoverAccount = (...a: Args<'recoverAccount'>) => api().call('recoverAccount', ...a);
export const setStaffAccess = (...a: Args<'setStaffAccess'>) => api().call('setStaffAccess', ...a);
export const staffFutureAppointments = (...a: Args<'staffFutureAppointments'>) => api().call('staffFutureAppointments', ...a);
export const revokeStaffSessions = (...a: Args<'revokeStaffSessions'>) => api().call('revokeStaffSessions', ...a);
