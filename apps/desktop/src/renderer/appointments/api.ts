import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the appointment screens touch window.desktop.api; main checks the method name against its
// allowlist. Every wrapper takes the api-client's own argument order (branch, id, body, role, mutation).
const api = () => window.desktop.api;

export const fetchAppointmentTypes = (...a: Args<'appointmentTypes'>) => api().call('appointmentTypes', ...a);
export const fetchAvailability = (...a: Args<'availability'>) => api().call('availability', ...a);
export const fetchAppointments = (...a: Args<'appointments'>) => api().call('appointments', ...a);
export const searchAppointments = (...a: Args<'searchAppointments'>) => api().call('searchAppointments', ...a);
export const fetchMember = (...a: Args<'member'>) => api().call('member', ...a);
export const fetchMembers = (...a: Args<'members'>) => api().call('members', ...a);
export const fetchCouple = (...a: Args<'couple'>) => api().call('couple', ...a);
export const book = (...a: Args<'book'>) => api().call('book', ...a);
export const move = (...a: Args<'moveAppointment'>) => api().call('moveAppointment', ...a);
export const cancel = (...a: Args<'cancelAppointment'>) => api().call('cancelAppointment', ...a);
export const changeDuration = (...a: Args<'changeDuration'>) => api().call('changeDuration', ...a);
export const preparedReminder = (...a: Args<'preparedReminder'>) => api().call('preparedReminder', ...a);
export const fetchConsultantAssignments = (...a: Args<'consultantAssignments'>) => api().call('consultantAssignments', ...a);
export const reassignConsultant = (...a: Args<'reassignConsultant'>) => api().call('reassignConsultant', ...a);
export const setTypeColour = (...a: Args<'setTypeColour'>) => api().call('setTypeColour', ...a);
export const setAppointmentColour = (...a: Args<'setAppointmentColour'>) => api().call('setAppointmentColour', ...a);
export const listDeskRequests = (...a: Args<'listDeskRequests'>) => api().call('listDeskRequests', ...a);
export const approveDeskRequest = (...a: Args<'approveDeskRequest'>) => api().call('approveDeskRequest', ...a);
export const declineDeskRequest = (...a: Args<'declineDeskRequest'>) => api().call('declineDeskRequest', ...a);
export const fetchMyColours = (...a: Args<'myColours'>) => api().call('myColours', ...a);
