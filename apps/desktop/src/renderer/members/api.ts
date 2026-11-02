import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the member screens touch window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const listPackages = (...a: Args<'listPackages'>) => api().call('listPackages', ...a);
export const priceList = (...a: Args<'priceList'>) => api().call('priceList', ...a);
export const createPackage = (...a: Args<'createPackage'>) => api().call('createPackage', ...a);
export const extendPackageExpiry = (...a: Args<'extendPackageExpiry'>) => api().call('extendPackageExpiry', ...a);
export const reassignTrainer = (...a: Args<'reassignTrainer'>) => api().call('reassignTrainer', ...a);
export const standingSeries = (...a: Args<'standingSeries'>) => api().call('standingSeries', ...a);
export const createSeries = (...a: Args<'createSeries'>) => api().call('createSeries', ...a);
export const changeSeries = (...a: Args<'changeSeries'>) => api().call('changeSeries', ...a);
export const stopSeries = (...a: Args<'stopSeries'>) => api().call('stopSeries', ...a);
export const createCoupleRequest = (...a: Args<'createCoupleRequest'>) => api().call('createCoupleRequest', ...a);
export const withdrawCoupleRequest = (...a: Args<'withdrawCoupleRequest'>) => api().call('withdrawCoupleRequest', ...a);
export const deskAnswerCoupleRequest = (...a: Args<'deskAnswerCoupleRequest'>) => api().call('deskAnswerCoupleRequest', ...a);
export const unlinkCouple = (...a: Args<'unlinkCouple'>) => api().call('unlinkCouple', ...a);
