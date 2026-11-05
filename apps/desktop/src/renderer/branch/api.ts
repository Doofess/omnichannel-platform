import type { ApiClient } from '../../shared/bridge';
import type { BridgeResult } from '../calendar/api';

export type { BridgeResult };
export type { ActingRole } from '../calendar/api';

type Args<K extends keyof ApiClient> = Parameters<ApiClient[K]>;

// The single place the branch screens touch window.desktop.api; main checks the method name against its allowlist.
const api = () => window.desktop.api;

export const team = (...a: Args<'team'>) => api().call('team', ...a);
export const card = (...a: Args<'card'>) => api().call('card', ...a);
export const saveCard = (...a: Args<'saveCard'>) => api().call('saveCard', ...a);
export const addCertificate = (...a: Args<'addCertificate'>) => api().call('addCertificate', ...a);
export const patchCertificate = (...a: Args<'patchCertificate'>) => api().call('patchCertificate', ...a);
export const removeCertificate = (...a: Args<'removeCertificate'>) => api().call('removeCertificate', ...a);
export const setVisibility = (...a: Args<'setVisibility'>) => api().call('setVisibility', ...a);
export const saveBranchInfo = (...a: Args<'saveBranchInfo'>) => api().call('saveBranchInfo', ...a);
export const saveBranchLocation = (...a: Args<'saveBranchLocation'>) => api().call('saveBranchLocation', ...a);
export const saveBranchGallery = (...a: Args<'saveBranchGallery'>) => api().call('saveBranchGallery', ...a);
export const publicBranch = (...a: Args<'publicBranch'>) => api().call('publicBranch', ...a);
export const myCard = (...a: Args<'myCard'>) => api().call('myCard', ...a);
export const importBatches = (...a: Args<'importBatches'>) => api().call('importBatches', ...a);
export const importBatch = (...a: Args<'importBatch'>) => api().call('importBatch', ...a);
export const approveImport = (...a: Args<'approveImport'>) => api().call('approveImport', ...a);
