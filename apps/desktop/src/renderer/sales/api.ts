import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the Sales screens touch window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const priceList = (...a: Args<'priceList'>) => api().call('priceList', ...a);
export const createPrice = (...a: Args<'createPrice'>) => api().call('createPrice', ...a);
export const updatePrice = (...a: Args<'updatePrice'>) => api().call('updatePrice', ...a);
export const retirePrice = (...a: Args<'retirePrice'>) => api().call('retirePrice', ...a);
export const monthlyTotals = (...a: Args<'monthlyTotals'>) => api().call('monthlyTotals', ...a);
