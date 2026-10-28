import type { ActingRole } from '../calendar/api';

export type { ActingRole };

// The inbox's only contact with window.desktop.api; main checks the method names against its allowlist.
const api = () => window.desktop.api;

export const fetchInbox = (branchId: string, role: ActingRole, cursor?: string) =>
  api().call('notifications', branchId, role, { limit: '30', ...(cursor ? { cursor } : {}) });
export const fetchNotification = (branchId: string, role: ActingRole, id: string) =>
  api().call('notification', branchId, role, id);
export const markRead = (branchId: string, role: ActingRole, id: string) =>
  api().call('markNotificationRead', branchId, role, id, { idempotencyKey: crypto.randomUUID() });

/** Day and month in words plus the time, in branch time (Asia/Jerusalem): "26 October, 16:00". */
export function formatWhen(iso: string, lang: 'he' | 'en'): string {
  try {
    const d = new Date(iso);
    const zone = { timeZone: 'Asia/Jerusalem' } as const;
    const day = new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', { ...zone, day: 'numeric', month: 'long' }).format(d);
    const time = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    return `${day}, ⁦${time}⁩`;
  } catch {
    return iso;
  }
}
