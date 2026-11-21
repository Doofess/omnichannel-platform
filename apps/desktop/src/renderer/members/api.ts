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
export const linkCouple = (...a: Args<'linkCouple'>) => api().call('linkCouple', ...a);
export const unlinkCouple = (...a: Args<'unlinkCouple'>) => api().call('unlinkCouple', ...a);
export const purchases = (...a: Args<'purchases'>) => api().call('purchases', ...a);
export const registerMember = (...a: Args<'registerMember'>) => api().call('registerMember', ...a);
export const updateClientNumber = (...a: Args<'updateClientNumber'>) => api().call('updateClientNumber', ...a);
export const updateMemberNames = (...a: Args<'updateMemberNames'>) => api().call('updateMemberNames', ...a);
export const updateMemberDetails = (...a: Args<'updateMemberDetails'>) => api().call('updateMemberDetails', ...a);
export const setMemberActivity = (...a: Args<'setMemberActivity'>) => api().call('setMemberActivity', ...a);
export const setMembershipExpiry = (...a: Args<'setMembershipExpiry'>) => api().call('setMembershipExpiry', ...a);
export const memberPhotos = (...a: Args<'memberPhotos'>) => api().call('memberPhotos', ...a);
export const readMember = (...a: Args<'member'>) => api().call('member', ...a);
export const setMemberColour = (...a: Args<'setMemberColour'>) => api().call('setMemberColour', ...a);
export const setCoupleColour = (...a: Args<'setCoupleColour'>) => api().call('setCoupleColour', ...a);
