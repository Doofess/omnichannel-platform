import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInboxPoller, createInboxService, createToaster, type InboxItem, type Toast } from '../../src/main/notify';

const item = (n: number): InboxItem => ({
  id: `n${n}`,
  title: `Title ${n}`,
  body: `Body ${n}`,
  created_at: `2026-10-28T10:00:0${n}.000Z`,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('inbox poller', () => {
  it('poller shows new items only once', async () => {
    const seen: string[] = [];
    // The server may repeat an item whose time equals `since`.
    const list = vi.fn(async (since: string) => [item(1), item(2)].filter((i) => i.created_at >= since));
    const shown: Toast[] = [];
    const poller = createInboxPoller({ list, show: (t) => shown.push(t), intervalMs: 1000 });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    for (const t of shown) if (t.kind === 'item') seen.push(t.item.id);
    expect(seen).toEqual(['n1', 'n2']);
    // The newest time seen is what the next poll asks for.
    expect(list).toHaveBeenLastCalledWith('2026-10-28T10:00:02.000Z');
    poller.stop();
  });

  it('more than 3 new items show one summary', async () => {
    const shown: Toast[] = [];
    const poller = createInboxPoller({
      list: async () => [1, 2, 3, 4, 5].map(item),
      show: (t) => shown.push(t),
      intervalMs: 1000,
    });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown).toEqual([{ kind: 'summary', count: 5 }]);
    poller.stop();
  });

  it('three new items show three notifications', async () => {
    const shown: Toast[] = [];
    const poller = createInboxPoller({ list: async () => [1, 2, 3].map(item), show: (t) => shown.push(t), intervalMs: 1000 });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown.map((t) => t.kind)).toEqual(['item', 'item', 'item']);
    poller.stop();
  });

  it('poller stops on sign-out', async () => {
    const list = vi.fn(async () => [] as InboxItem[]);
    const poller = createInboxPoller({ list, show: () => {}, intervalMs: 1000 });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(1000);
    expect(list).toHaveBeenCalledTimes(1);
    poller.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('an answer that arrives after stop is not shown', async () => {
    let release: (v: InboxItem[]) => void = () => {};
    const shown: Toast[] = [];
    const poller = createInboxPoller({
      list: () => new Promise<InboxItem[]>((r) => (release = r)),
      show: (t) => shown.push(t),
      intervalMs: 1000,
    });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(1000);
    poller.stop();
    release([item(1)]);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown).toEqual([]);
  });

  it('a failing poll does not stop the poller', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([item(1)]);
    const shown: Toast[] = [];
    const poller = createInboxPoller({ list, show: (t) => shown.push(t), intervalMs: 1000 });
    poller.start('2026-10-28T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(2000);
    expect(shown).toHaveLength(1);
    poller.stop();
  });
});

describe('inbox service', () => {
  it('signing out dismisses the toasts of the signed-out user', () => {
    const closeToasts = vi.fn();
    const inbox = createInboxService({ getClient: () => null, branchId: () => 'b1', show: () => {}, closeToasts });
    inbox.signedIn();
    expect(closeToasts).not.toHaveBeenCalled();
    inbox.signedOut();
    expect(closeToasts).toHaveBeenCalledTimes(1);
  });
});

describe('inbox service and the chosen branch', () => {
  const me = { language: 'en', branches: [
    { branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'] },
    { branch_id: 'b2', admission: 'admitted', staff_roles: ['manager'] },
  ] };
  function setup(initial: string | null) {
    let branch = initial;
    let now = new Date('2026-10-28T10:00:00.000Z');
    const notifications = vi.fn(async (_b: string, _r: string, _q?: unknown) => ({ data: [item(1)], page: { has_more: false } }));
    const activityCount = vi.fn(async (_b: string, _r: string) => ({ count: 7 }));
    const client = { me: vi.fn(async () => me), notifications, activityCount };
    const shown: Toast[] = [];
    const closeToasts = vi.fn();
    const inbox = createInboxService({
      getClient: () => client as never,
      branchId: () => branch,
      show: (t) => shown.push(t),
      closeToasts,
      intervalMs: 1000,
      now: () => now,
    });
    return { inbox, notifications, activityCount, client, shown, closeToasts, choose: (b: string | null) => void (branch = b), setNow: (iso: string) => void (now = new Date(iso)) };
  }

  it('nothing is polled before a branch is chosen', async () => {
    const t = setup(null);
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.notifications).not.toHaveBeenCalled();
    expect(t.client.me).not.toHaveBeenCalled();
    expect(t.shown).toEqual([]);
    expect(await t.inbox.unreadCount()).toEqual({ ok: true, data: 0 });
    expect(t.notifications).not.toHaveBeenCalled();
    expect(t.activityCount).not.toHaveBeenCalled();
    t.inbox.signedOut();
  });

  it('polls only the chosen branch', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications.mock.calls.map((c) => [c[0], c[1]])).toEqual([['b1', 'trainer']]);
    expect(await t.inbox.unreadCount()).toEqual({ ok: true, data: 7 });
    expect(t.activityCount.mock.calls.at(-1)).toEqual(['b1', 'trainer']);
    t.choose('b2');
    t.inbox.branchChosen();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications.mock.calls.at(-1)?.slice(0, 2)).toEqual(['b2', 'manager']);
    expect(t.notifications.mock.calls.every((c) => c[0] === 'b1' || c[0] === 'b2')).toBe(true);
    t.inbox.signedOut();
  });

  it('the count reads /me/activity/count for the acting role the renderer names, and caps at 100', async () => {
    const t = setup('b1');
    t.activityCount.mockResolvedValueOnce({ count: 250 });
    expect(await t.inbox.unreadCount()).toEqual({ ok: true, data: 100 });
    // A role the person does not hold at the branch falls back to their first one.
    expect(await t.inbox.unreadCount('manager')).toEqual({ ok: true, data: 7 });
    expect(t.activityCount.mock.calls.at(-1)).toEqual(['b1', 'trainer']);
    // The pop-up poll still reads the notices, not the feed.
    expect(t.notifications).not.toHaveBeenCalled();
    t.choose('b2');
    expect(await t.inbox.unreadCount('manager')).toEqual({ ok: true, data: 7 });
    expect(t.activityCount.mock.calls.at(-1)).toEqual(['b2', 'manager']);
  });

  it('branchChosen restarts the poller from now: earlier items of the new branch are not toasted', async () => {
    const t = setup(null);
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.notifications).not.toHaveBeenCalled();
    t.setNow('2026-10-28T10:30:00.000Z');
    t.choose('b2');
    t.inbox.branchChosen();
    await vi.advanceTimersByTimeAsync(1000);
    // The first read asks only for what is newer than the moment of the choice.
    expect(t.notifications.mock.calls[0]?.[2]).toMatchObject({ since: '2026-10-28T10:30:00.000Z' });
    t.inbox.signedOut();
  });

  it('a branch chosen but not yet announced is not polled before branchChosen restarts the poller', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications).toHaveBeenCalledTimes(1);
    // The choice is made (the tile is still being written): ticks in between must not read b2 from the old cursor.
    t.choose('b2');
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.notifications.mock.calls.some((c) => c[0] === 'b2')).toBe(false);
    t.inbox.branchChosen();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications.mock.calls.at(-1)?.[0]).toBe('b2');
    t.inbox.signedOut();
  });

  it('choosing the same branch again keeps the poller going from where it was, and its toasts', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications).toHaveBeenCalledTimes(1);
    // Continue on the same branch in the chooser opened from Settings: what came in since the last read is still announced.
    t.setNow('2026-10-28T10:30:00.000Z');
    t.inbox.branchChosen();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications).toHaveBeenCalledTimes(2);
    expect((t.notifications.mock.calls[1]?.[2] as { since?: string }).since).not.toBe('2026-10-28T10:30:00.000Z');
    expect(t.closeToasts).not.toHaveBeenCalled();
    t.inbox.signedOut();
  });

  it('a switch to another branch closes the toasts of the branch left', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.closeToasts).not.toHaveBeenCalled();
    t.choose('b2');
    t.inbox.branchChosen();
    expect(t.closeToasts).toHaveBeenCalledTimes(1);
    t.inbox.signedOut();
  });

  it('the same branch chosen again after it ended starts the poller again', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications).toHaveBeenCalledTimes(1);
    // The branch ends (access off): the main process leaves it and stops the poller. Access comes back and the person picks it again.
    t.choose(null);
    t.inbox.signedOut();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.notifications).toHaveBeenCalledTimes(1);
    t.setNow('2026-10-28T10:30:00.000Z');
    t.choose('b1');
    t.inbox.branchChosen();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.notifications).toHaveBeenCalledTimes(2);
    expect(t.notifications.mock.calls[1]?.[2]).toMatchObject({ since: '2026-10-28T10:30:00.000Z' });
    t.inbox.signedOut();
  });

  it('leaving the branch stops the poll and the count reads 0', async () => {
    const t = setup('b1');
    t.inbox.signedIn();
    t.choose(null);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.notifications).not.toHaveBeenCalled();
    expect(await t.inbox.unreadCount()).toEqual({ ok: true, data: 0 });
    t.inbox.signedOut();
  });
});

describe('toaster', () => {
  function fakeNotification() {
    const made: {
      options: { title: string; body: string };
      shown: boolean;
      closed: boolean;
      click: () => void;
      dismiss: () => void;
    }[] = [];
    class Fake {
      static isSupported = () => true;
      private handlers: Record<string, () => void> = {};
      private rec: (typeof made)[number];
      constructor(options: { title: string; body: string }) {
        this.rec = {
          options,
          shown: false,
          closed: false,
          click: () => this.handlers['click']?.(),
          dismiss: () => this.handlers['close']?.(),
        };
        made.push(this.rec);
      }
      on(event: 'click' | 'close', cb: () => void) {
        this.handlers[event] = cb;
        return this;
      }
      show() {
        this.rec.shown = true;
      }
      close() {
        this.rec.closed = true;
      }
    }
    return { Fake, made };
  }

  it('shows an item with its text and opens it on click', () => {
    const { Fake, made } = fakeNotification();
    const opened: (string | null)[] = [];
    const show = createToaster({ Notification: Fake, summaryTitle: (n) => `${n} new`, onOpen: (id) => opened.push(id) });
    show({ kind: 'item', item: item(1) });
    expect(made[0]).toMatchObject({ options: { title: 'Title 1', body: 'Body 1' }, shown: true });
    made[0]!.click();
    expect(opened).toEqual(['n1']);
  });

  it('shows the summary with the count and opens the inbox list on click', () => {
    const { Fake, made } = fakeNotification();
    const opened: (string | null)[] = [];
    const show = createToaster({ Notification: Fake, summaryTitle: (n) => `${n} new`, onOpen: (id) => opened.push(id) });
    show({ kind: 'summary', count: 7 });
    expect(made[0]!.options.title).toBe('7 new');
    made[0]!.click();
    expect(opened).toEqual([null]);
  });

  it('closeAll closes every toast still on screen and forgets them', () => {
    const { Fake, made } = fakeNotification();
    const show = createToaster({ Notification: Fake, summaryTitle: (n) => `${n} new`, onOpen: () => {} });
    show({ kind: 'item', item: item(1) });
    show({ kind: 'item', item: item(2) });
    show({ kind: 'summary', count: 5 });
    show.closeAll();
    expect(made.map((m) => m.closed)).toEqual([true, true, true]);
    show({ kind: 'item', item: item(3) });
    show.closeAll();
    expect(made.map((m) => m.closed)).toEqual([true, true, true, true]);
    // Nothing is left to close a second time.
    made.forEach((m) => (m.closed = false));
    show.closeAll();
    expect(made.map((m) => m.closed)).toEqual([false, false, false, false]);
  });

  it('a toast the user clicked or dismissed is no longer held', () => {
    const { Fake, made } = fakeNotification();
    const show = createToaster({ Notification: Fake, summaryTitle: (n) => `${n} new`, onOpen: () => {} });
    show({ kind: 'item', item: item(1) });
    show({ kind: 'item', item: item(2) });
    show({ kind: 'item', item: item(3) });
    made[0]!.click();
    made[1]!.dismiss();
    show.closeAll();
    expect(made.map((m) => m.closed)).toEqual([false, false, true]);
  });

  it('shows nothing where notifications are not supported', () => {
    const { Fake, made } = fakeNotification();
    Fake.isSupported = () => false;
    createToaster({ Notification: Fake, summaryTitle: String, onOpen: () => {} })({ kind: 'summary', count: 4 });
    expect(made).toEqual([]);
  });
});
