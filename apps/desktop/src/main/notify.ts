import { defaultRole, rolesAt } from '@omni/client-core/roles';
import type { Me, Notification as ApiNotification } from '@omni/api-contract';
import type { ActingRole } from '@omni/api-client';
import { formFor, t as translate } from '@omni/strings';
import type { BridgeResult } from '../shared/bridge';
import { problemResult, toBridgeResult, type ApiClientLike } from './api-bridge';

// Windows notifications for new inbox items. The main process polls while somebody is signed in; the renderer only
// hears about a click (the item id), never a token.

type Lang = 'he' | 'en';

export const POLL_INTERVAL_MS = 60_000;
/** More new items than this in one poll collapse into a single summary notification. */
export const MAX_INDIVIDUAL = 3;
const SEEN_CAP = 200;

export type InboxItem = Pick<ApiNotification, 'id' | 'title' | 'body' | 'created_at'>;
export type Toast = { kind: 'item'; item: InboxItem } | { kind: 'summary'; count: number };

export interface InboxPoller {
  /** `since` is an ISO instant: only items created at or after it are announced. */
  start(since: string): void;
  stop(): void;
}

export interface InboxPollerDeps {
  /** New items since the instant; may repeat items already shown (the poller drops those). */
  list(since: string): Promise<InboxItem[]>;
  show(toast: Toast): void;
  intervalMs?: number;
}

export function createInboxPoller({ list, show, intervalMs = POLL_INTERVAL_MS }: InboxPollerDeps): InboxPoller {
  let timer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;

  return {
    start(since) {
      this.stop();
      const mine = ++generation;
      let newest = since;
      let busy = false;
      const shown = new Set<string>();
      timer = setInterval(() => {
        if (busy) return;
        busy = true;
        void (async () => {
          try {
            const items = await list(newest);
            if (mine !== generation) return; // signed out while the answer was on its way
            const fresh = items
              .filter((i) => !shown.has(i.id))
              .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
            for (const i of fresh) {
              shown.add(i.id);
              if (i.created_at > newest) newest = i.created_at;
            }
            // Bounded memory: only ids at the newest instant can come back, so older ones may go.
            if (shown.size > SEEN_CAP) for (const id of [...shown].slice(0, shown.size - SEEN_CAP)) shown.delete(id);
            if (fresh.length > MAX_INDIVIDUAL) show({ kind: 'summary', count: fresh.length });
            else for (const item of fresh) show({ kind: 'item', item });
          } catch {
            // Offline or a server error: the next tick tries again from the same instant.
          } finally {
            busy = false;
          }
        })();
      }, intervalMs);
    },
    stop() {
      generation += 1;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

/** The part of Electron's Notification class the toaster uses (a fake in the tests). */
export interface NotificationLike {
  on(event: 'click' | 'close', cb: () => void): unknown;
  show(): void;
  close(): void;
}
export interface NotificationCtor {
  new (options: { title: string; body: string }): NotificationLike;
  isSupported(): boolean;
}

export interface ToasterDeps {
  Notification: NotificationCtor;
  summaryTitle(count: number, lang: Lang): string;
  /** A click: the item id, or null for the summary (show the inbox list). The caller focuses the window. */
  onOpen(id: string | null): void;
}

export type Toaster = ((toast: Toast, lang?: Lang) => void) & {
  /** Closes the toasts still on screen (a sign-out must not leave them in the Action Center of a shared PC). */
  closeAll(): void;
};

export function createToaster({ Notification, summaryTitle, onOpen }: ToasterDeps): Toaster {
  // Held so they can be closed; a toast leaves the set when it is clicked or closed.
  const shown = new Set<NotificationLike>();
  const toaster: Toaster = Object.assign(
    (toast: Toast, lang: Lang = 'en') => {
      if (!Notification.isSupported()) return;
      const n =
        toast.kind === 'item'
          ? new Notification({ title: toast.item.title, body: toast.item.body })
          : new Notification({ title: summaryTitle(toast.count, lang), body: '' });
      n.on('click', () => {
        shown.delete(n);
        onOpen(toast.kind === 'item' ? toast.item.id : null);
      });
      n.on('close', () => shown.delete(n));
      shown.add(n);
      n.show();
    },
    {
      closeAll() {
        const open = [...shown];
        shown.clear();
        for (const n of open) n.close();
      },
    },
  );
  return toaster;
}

type Api = {
  me(): Promise<Me>;
  notifications(
    branchId: string,
    role: ActingRole,
    q?: { unread_only?: 'true' | 'false'; since?: string; limit?: string },
  ): Promise<{ data: ApiNotification[]; page: { has_more: boolean } }>;
  activityCount(branchId: string, role: ActingRole): Promise<{ count: number }>;
};

export interface InboxServiceDeps {
  getClient(): ApiClientLike | null;
  /** The branch the signed-in session works in; null until one is chosen. */
  branchId(): string | null;
  /** Receives the toasts with the signed-in user's language; main builds it from createToaster and the window. */
  show(toast: Toast, lang: Lang): void;
  /** Dismisses the toasts already shown; called on every sign-out. */
  closeToasts?(): void;
  intervalMs?: number;
  now?: () => Date;
}

export interface InboxService {
  /** The session is fully signed in (the WhatsApp code is verified): start polling. */
  signedIn(): void;
  /** Any end of the session, or leaving the branch in use: stop polling. */
  signedOut(): void;
  /** A branch was chosen: polling restarts from now, so earlier items of that branch are never toasted. */
  branchChosen(): void;
  /** The Activity count for the signed-in staff member as `role` (the first role at the branch when absent or not held), capped at 100. */
  unreadCount(role?: ActingRole): Promise<BridgeResult<number>>;
}

export const UNREAD_CAP = 100;

export function createInboxService(deps: InboxServiceDeps): InboxService {
  let lang: Lang = 'en';
  const api = (): Api | null => deps.getClient() as unknown as Api | null;
  /** The role whose inbox the desktop watches: the staff member's first staff role at the pilot branch. */
  const context = async (client: Api, branchId: string): Promise<{ role: ActingRole; me: Me } | null> => {
    const me = await client.me();
    lang = me.language;
    const role = defaultRole(rolesAt(me, branchId));
    return role ? { role, me } : null;
  };

  // The branch the running poller was started for. A tick that finds another branch chosen polls nothing until
  // `branchChosen` restarts the poller from that moment, so earlier items of the new branch are never toasted.
  let polledBranch: string | null = null;
  const poller = createInboxPoller({
    intervalMs: deps.intervalMs ?? POLL_INTERVAL_MS,
    show: (toast) => deps.show(toast, lang),
    list: async (since) => {
      const client = api();
      // No branch chosen: nothing is polled.
      const branchId = deps.branchId();
      if (!client || branchId === null || branchId !== polledBranch) return [];
      const ctx = await context(client, branchId);
      if (!ctx) return [];
      const page = await client.notifications(branchId, ctx.role, { unread_only: 'true', since, limit: '50' });
      return page.data;
    },
  });

  const start = () => {
    polledBranch = deps.branchId();
    poller.start((deps.now?.() ?? new Date()).toISOString());
  };

  return {
    signedIn: start,
    // The same branch chosen again (Continue in the chooser opened from Settings) keeps the poller where it was, so what
    // came in since its last read is still announced. Another branch closes the toasts of the branch left and starts from now.
    branchChosen: () => {
      if (deps.branchId() === polledBranch) return;
      deps.closeToasts?.();
      start();
    },
    signedOut: () => {
      poller.stop();
      // Also the path of a branch that ended: no branch is polled now, so the same branch chosen again starts the poller.
      polledBranch = null;
      deps.closeToasts?.();
    },
    async unreadCount(role) {
      const client = api();
      if (!client) return problemResult(401, 'UNAUTHENTICATED');
      const branchId = deps.branchId();
      return toBridgeResult(async () => {
        if (branchId === null) return 0;
        const ctx = await context(client, branchId);
        if (!ctx) return 0;
        // The count is per acting role (D380): the one the window acts as, when the person holds it here.
        const as = role !== undefined && rolesAt(ctx.me, branchId).includes(role) ? role : ctx.role;
        const { count } = await client.activityCount(branchId, as);
        return Math.min(count, UNREAD_CAP);
      });
    },
  };
}

/** Text of the summary notification in the signed-in user's language (the Windows toast has no renderer). */
export const summaryTitle = (count: number, lang: Lang): string =>
  translate('inbox.newSummary', { lang, form: formFor(null) }, { count });
