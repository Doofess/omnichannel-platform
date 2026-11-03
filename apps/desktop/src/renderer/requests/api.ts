import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the request screens touch window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const creditRequests = (...a: Args<'creditRequests'>) => api().call('creditRequests', ...a);
export const creditRequest = (...a: Args<'creditRequest'>) => api().call('creditRequest', ...a);
export const approveCreditRequest = (...a: Args<'approveCreditRequest'>) => api().call('approveCreditRequest', ...a);
export const rejectCreditRequest = (...a: Args<'rejectCreditRequest'>) => api().call('rejectCreditRequest', ...a);
export const withdrawCreditRequest = (...a: Args<'withdrawCreditRequest'>) => api().call('withdrawCreditRequest', ...a);
export const requestFreeWorkout = (...a: Args<'requestFreeWorkout'>) => api().call('requestFreeWorkout', ...a);
export const giveFreeWorkout = (...a: Args<'giveFreeWorkout'>) => api().call('giveFreeWorkout', ...a);
