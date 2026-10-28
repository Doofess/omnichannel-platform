import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInboxPoller, createToaster, type InboxItem, type Toast } from '../../src/main/notify';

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

describe('toaster', () => {
  function fakeNotification() {
    const made: { options: { title: string; body: string }; shown: boolean; click: () => void }[] = [];
    class Fake {
      static isSupported = () => true;
      private handler: () => void = () => {};
      private rec: (typeof made)[number];
      constructor(options: { title: string; body: string }) {
        this.rec = { options, shown: false, click: () => this.handler() };
        made.push(this.rec);
      }
      on(_event: 'click', cb: () => void) {
        this.handler = cb;
        return this;
      }
      show() {
        this.rec.shown = true;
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

  it('shows nothing where notifications are not supported', () => {
    const { Fake, made } = fakeNotification();
    Fake.isSupported = () => false;
    createToaster({ Notification: Fake, summaryTitle: String, onOpen: () => {} })({ kind: 'summary', count: 4 });
    expect(made).toEqual([]);
  });
});
