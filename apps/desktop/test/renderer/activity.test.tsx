// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { ActivityItem, CreditRequest } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import shellCss from '../../src/renderer/app/shell.css?raw';
import { ActivityPage } from '../../src/renderer/activity/ActivityPage';
import { Providers } from '../../src/renderer/app/Providers';
import { Shell } from '../../src/renderer/app/Shell';
import { dialogOf, en, must } from './appointments/bookFixtures';
import { installApi, flush, type Handler } from './calendar/fakeApi';
import { buttonByText, cleanup, click, render, setNavigatorLanguage, stubMatchMedia } from './helpers';

// Day headings and ages are Asia/Jerusalem days, so the clock is pinned (13:00 Jerusalem on the 10th, no DST change near it).
const NOW = '2026-11-10T11:00:00Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const MANAGER = ['requests.decide_free_workout', 'requests.decide_no_charge', 'credits.grant_free_workout', 'credits.cancel_no_charge'];
const NONE: string[] = [];

const ago = (hours: number) => Temporal.Instant.from(NOW).subtract({ hours }).toString();

function req(over: Partial<CreditRequest> = {}): CreditRequest {
  return {
    id: 'r1',
    kind: 'free_workout',
    state: 'open',
    branch_id: 'b1',
    member: { member_id: 'M1', display_name: 'Dana Levi' },
    partner: null,
    workout_kind: 'personal',
    appointment: null,
    reason: 'Missed a session because of an injury',
    requested_by: { staff_id: 'S2', display_name: 'Ron Trainer' },
    requested_role: 'trainer',
    decided_by: null,
    decision_note: null,
    created_at: ago(72),
    decided_at: null,
    sale_id: null,
    version: 1,
    ...over,
  } as CreditRequest;
}

const notice = (id: string, at: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'appointment_created',
  title: `Title ${id}`,
  body: `Body ${id}`,
  target: { kind: 'appointment', id: `a-${id}` },
  created_at: at,
  read_at: null as string | null,
  ...over,
});

const noticeItem = (n: ReturnType<typeof notice>): ActivityItem => ({
  type: 'notice',
  id: n.id,
  at: n.created_at,
  attention: n.read_at === null,
  notice: n as never,
  request: null,
  notice_ids: [],
});
const requestItem = (r: CreditRequest, over: Partial<ActivityItem> = {}): ActivityItem => ({
  type: 'request',
  id: r.id,
  at: r.decided_at ?? r.created_at,
  attention: r.state === 'open',
  notice: null,
  request: r,
  notice_ids: [],
  ...over,
});

const page = (items: ActivityItem[], next: string | null = null) => ({ data: items, page: { has_more: next !== null, next_cursor: next } });

const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const pressLabel = (scope: ParentNode, label: string) =>
  click(must(scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), `button ${label}`));
const chip = (host: ParentNode, name: 'all' | 'unread' | 'requests') => host.querySelector<HTMLButtonElement>(`[data-testid="activity-chip-${name}"]`);

function mount(
  handlers: Record<string, Handler>,
  props: { role?: 'manager' | 'trainer'; perms?: string[]; openId?: string | null; onOpenTarget?: (t: { kind: string; id: string }) => void } = {},
) {
  const call = installApi(handlers);
  const onCountChange = vi.fn();
  const ui = (role: 'manager' | 'trainer'): ReactNode => (
    <Providers me={en}>
      <ActivityPage
        branchId="b1"
        role={role}
        powers={requestPowers(props.perms ?? MANAGER)}
        ownStaffId="S1"
        openId={props.openId ?? null}
        onCountChange={onCountChange}
        {...(props.onOpenTarget ? { onOpenTarget: props.onOpenTarget } : {})}
      />
    </Providers>
  );
  const host = render(ui(props.role ?? 'manager'));
  return { host, call, onCountChange };
}

describe('sidebar', () => {
  const shell = (unread: number) =>
    render(
      <Providers me={en}>
        <Shell section="calendar" onSection={() => {}} role="manager" desk sales staff unread={unread}>
          <p>content</p>
        </Shell>
      </Providers>,
    );

  it('has one Activity item and neither Requests nor Notifications, in the place Requests had', () => {
    const labels = [...shell(0).querySelectorAll('nav button .nav-label')].map((l) => l.textContent);
    expect(labels).toEqual(['Home', 'Activity', 'Calendar', 'Members', 'Sales', 'Staff', 'Branch', 'Settings']);
  });

  it('shows a red count: 99+ at 100, the number below it, nothing at 0', () => {
    expect(shell(100).querySelector('[data-testid="activity-badge"]')?.textContent).toBe('99+');
    cleanup();
    const host = shell(7);
    expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('7');
    expect(host.querySelector('[data-testid="activity-badge"]')?.getAttribute('aria-label')).toBe('7 unread');
    expect(host.querySelector('[data-testid="activity-badge"]')?.closest('button')?.textContent).toContain('Activity');
    cleanup();
    expect(shell(0).querySelector('[data-testid="activity-badge"]')).toBeNull();
  });

  it('paints the badge with the danger colour', () => {
    const block = /\.badge\s*\{[^}]*\}/.exec(shellCss)?.[0] ?? '';
    expect(block).toContain('var(--danger)');
    expect(block).not.toContain('var(--accent)');
  });
});

describe('chips and headings', () => {
  it('has All, Unread and Requests chips, All selected at first, and the title carries the bell icon (D437)', async () => {
    const { host, call } = mount({ activity: () => page([]) });
    await flush();
    expect(chip(host, 'all')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(host, 'unread')?.getAttribute('aria-pressed')).toBe('false');
    expect(chip(host, 'requests')?.textContent).toBe('Requests');
    expect(host.querySelector('h1 > svg[data-icon="bell"]')).not.toBeNull();
    expect(calls(call, 'activity')[0]!.slice(0, 4)).toEqual(['activity', 'b1', 'manager', { filter: 'all', limit: '30' }]);
  });

  it('a role without request permissions has no Requests chip', async () => {
    const { host } = mount({ activity: () => page([]) }, { role: 'trainer', perms: NONE });
    await flush();
    expect(chip(host, 'all')).not.toBeNull();
    expect(chip(host, 'unread')).not.toBeNull();
    expect(chip(host, 'requests')).toBeNull();
  });

  it('a chip asks the server for that filter and shows its own empty text', async () => {
    const { host, call } = mount({ activity: () => page([]) });
    await flush();
    expect(host.textContent).toContain('Nothing here yet.');
    await click(chip(host, 'unread'));
    await flush();
    expect(calls(call, 'activity').at(-1)![3]).toMatchObject({ filter: 'unread' });
    expect(chip(host, 'unread')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.textContent).toContain('Nothing unread.');
    await click(chip(host, 'requests'));
    await flush();
    expect(calls(call, 'activity').at(-1)![3]).toMatchObject({ filter: 'requests' });
    expect(host.textContent).toContain('No requests yet.');
  });

  it('goes back to All when the acting role changes', async () => {
    const call = installApi({ activity: () => page([]) });
    function Harness() {
      const [role, setRole] = useState<'manager' | 'trainer'>('manager');
      return (
        <Providers me={en}>
          <button type="button" data-testid="swap" onClick={() => setRole('trainer')} />
          <ActivityPage branchId="b1" role={role} powers={requestPowers(MANAGER)} ownStaffId="S1" openId={null} onCountChange={() => {}} />
        </Providers>
      );
    }
    const host = render(<Harness />);
    await flush();
    await click(chip(host, 'unread'));
    await flush();
    expect(chip(host, 'unread')?.getAttribute('aria-pressed')).toBe('true');
    await click(host.querySelector('[data-testid="swap"]'));
    await flush();
    expect(chip(host, 'all')?.getAttribute('aria-pressed')).toBe('true');
    expect(calls(call, 'activity').at(-1)!.slice(1, 4)).toEqual(['b1', 'trainer', { filter: 'all', limit: '30' }]);
  });

  it('heads each Jerusalem day: Today, Yesterday, then the weekday and date', async () => {
    const items = [
      noticeItem(notice('n1', '2026-11-10T08:00:00Z')),
      // 00:30 on the 10th in Jerusalem, still the 9th in UTC.
      noticeItem(notice('n2', '2026-11-09T22:30:00Z')),
      noticeItem(notice('n3', '2026-11-09T12:00:00Z')),
      noticeItem(notice('n4', '2026-11-03T10:00:00Z')),
    ];
    const { host } = mount({ activity: () => page(items) });
    await flush();
    const heads = [...host.querySelectorAll('.act-day')].map((h) => h.textContent ?? '');
    expect(heads).toHaveLength(3);
    expect(heads[0]).toBe('Today');
    expect(heads[1]).toBe('Yesterday');
    expect(heads[2]!.replace(/[⁦⁩]/g, '')).toMatch(/Tuesday.*3 November/);
    expect(host.querySelectorAll('.act-day + .act-rows [data-notification]')).toHaveLength(4);
    expect(host.querySelector('.act-day')?.nextElementSibling?.querySelectorAll('[data-notification]')).toHaveLength(2);
  });

  it('Load more asks with the cursor and drops an id it already holds', async () => {
    const a = noticeItem(notice('a', '2026-11-10T09:00:00Z'));
    const b = noticeItem(notice('b', '2026-11-10T08:00:00Z'));
    const c = noticeItem(notice('c', '2026-11-10T07:00:00Z'));
    const { host, call } = mount({ activity: (_b, _r, q) => ((q as { cursor?: string }).cursor ? page([b, c]) : page([a, b], 'cur1')) });
    await flush();
    await press(host, 'Load more');
    await flush();
    expect(calls(call, 'activity')[1]![3]).toMatchObject({ cursor: 'cur1', filter: 'all' });
    expect([...host.querySelectorAll('[data-notification]')].map((e) => e.getAttribute('data-notification'))).toEqual(['a', 'b', 'c']);
    expect(buttonByText(host, 'Load more')).toBeNull();
  });

  it('a Load more answer that lands after the chip changed is dropped: the new list keeps its own rows and cursor', async () => {
    const a = noticeItem(notice('a', '2026-11-10T09:00:00Z'));
    const b = noticeItem(notice('b', '2026-11-10T08:00:00Z'));
    const old = noticeItem(notice('old', '2026-11-10T07:00:00Z'));
    const u1 = noticeItem(notice('u1', '2026-11-10T06:00:00Z'));
    let release: (v: unknown) => void = () => {};
    const held = new Promise((r) => (release = r));
    const { host, call } = mount({
      activity: (_b, _r, q) => {
        const { cursor, filter } = q as { cursor?: string; filter: string };
        if (filter === 'all') return cursor ? held : page([a, b], 'curAll');
        return cursor ? page([]) : page([u1], 'curUnread');
      },
    });
    await flush();
    await press(host, 'Load more');
    await click(chip(host, 'unread'));
    await flush();
    release(page([old], 'curAllNext'));
    await flush();
    expect([...host.querySelectorAll('[data-notification]')].map((e) => e.getAttribute('data-notification'))).toEqual(['u1']);
    await press(host, 'Load more');
    await flush();
    expect(calls(call, 'activity').at(-1)![3]).toMatchObject({ filter: 'unread', cursor: 'curUnread' });
  });

  it('a plain reload (the window gets the focus back) keeps the pages already loaded and the cursor of the last one', async () => {
    const [n, a, b, c, d] = ['n', 'a', 'b', 'c', 'd'].map((id, i) => noticeItem(notice(id, `2026-11-10T0${9 - i}:00:00Z`)));
    let first = 0;
    const { host, call } = mount({
      activity: (_b, _r, q) => {
        if ((q as { cursor?: string }).cursor) return page([c!, d!], 'cur2');
        first += 1;
        return first === 1 ? page([a!, b!], 'cur1') : page([n!, a!, b!], 'cur1');
      },
    });
    await flush();
    await press(host, 'Load more');
    await flush();
    const ids = () => [...host.querySelectorAll('[data-notification]')].map((e) => e.getAttribute('data-notification'));
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush();
    expect(ids()).toEqual(['n', 'a', 'b', 'c', 'd']);
    await press(host, 'Load more');
    await flush();
    expect(calls(call, 'activity').at(-1)![3]).toMatchObject({ cursor: 'cur2' });
  });

  it('a plain reload orders rows in the same millisecond by their microseconds, as the server does', async () => {
    // Page 1 ends with m at .000500. A held row at .000900 is newer and not on page 1 (it moved), so it goes; one at
    // .000100 is older, so it stays, whatever their ids say.
    const top = noticeItem(notice('top', '2026-11-10T09:00:00.000000Z'));
    const m = noticeItem(notice('m', '2026-11-10T08:00:00.000500Z'));
    const gone = noticeItem(notice('a', '2026-11-10T08:00:00.000900Z'));
    const kept = noticeItem(notice('z', '2026-11-10T08:00:00.000100Z'));
    let first = 0;
    const { host } = mount({
      activity: (_b, _r, q) => {
        if ((q as { cursor?: string }).cursor) return page([gone, kept], 'cur2');
        first += 1;
        return first === 1 ? page([top, m], 'cur1') : page([top, m], 'cur1');
      },
    });
    await flush();
    await press(host, 'Load more');
    await flush();
    const ids = () => [...host.querySelectorAll('[data-notification]')].map((e) => e.getAttribute('data-notification'));
    expect(ids()).toEqual(['top', 'm', 'a', 'z']);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush();
    expect(ids()).toEqual(['top', 'm', 'z']);
  });
});

describe('rows', () => {
  it('an open request is a card with round approve and reject, a decided one is a compact row that opens it', async () => {
    const open = req({ id: 'r1' });
    const done = req({ id: 'r2', state: 'approved', member: { member_id: 'M2', display_name: 'Noa Cohen' }, decided_at: ago(2) });
    const { host } = mount({
      activity: () => page([requestItem(open), requestItem(done)]),
      creditRequest: (_b, id) => (id === 'r2' ? done : open),
    });
    await flush();
    const card = must(host.querySelector<HTMLElement>('article[data-request="r1"]'), 'card');
    expect(card.querySelector('button[aria-label="Approve the request for Dana Levi"]')).not.toBeNull();
    const row = must(host.querySelector<HTMLElement>('button[data-request="r2"]'), 'row');
    expect(row.textContent).toContain('Noa Cohen');
    await click(row);
    await flush();
    expect(must(dialogOf(host, 'Requests'), 'window').textContent).toContain('Noa Cohen');
  });

  it('a request carrying unread notices has the unread marker, and opening it marks each notice read, then asks for the count', async () => {
    const open = req();
    const { host, call, onCountChange } = mount({
      activity: () => page([requestItem(open, { notice_ids: ['n1', 'n2'] })]),
      creditRequest: () => open,
      markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-10T11:00:00Z' }),
    });
    await flush();
    expect(host.querySelector('[data-request="r1"]')?.closest('[data-unread]')).not.toBeNull();
    await press(host, 'Open request');
    await flush();
    expect(calls(call, 'markNotificationRead').map((c) => c[3])).toEqual(['n1', 'n2']);
    expect(onCountChange).toHaveBeenCalled();
    expect(calls(call, 'creditRequest')[0]!.slice(0, 4)).toEqual(['creditRequest', 'b1', 'r1', 'manager']);
  });

  it('deciding through the dialog reads the list and the count again at once', async () => {
    const open = req();
    let state: CreditRequest = open;
    const { host, call, onCountChange } = mount({
      activity: () => page([requestItem(state)]),
      approveCreditRequest: () => {
        state = { ...open, state: 'approved', decided_at: ago(0) };
        return state;
      },
    });
    await flush();
    const listReads = calls(call, 'activity').length;
    onCountChange.mockClear();
    await pressLabel(host, 'Approve the request for Dana Levi');
    await flush();
    await press(must(dialogOf(host, 'Approve the Request'), 'd'), 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[0]![3]).toEqual({ expected_version: 1 });
    expect(onCountChange).toHaveBeenCalled();
    expect(calls(call, 'activity').length).toBeGreaterThan(listReads);
    expect(host.querySelector('article[data-request="r1"]')).toBeNull();
    expect(host.querySelector('button[data-request="r1"]')).not.toBeNull();
  });

  it('a decision made in the request window reads the count again too', async () => {
    const open = req();
    const { host, onCountChange } = mount({
      activity: () => page([requestItem(open)]),
      creditRequest: () => open,
      approveCreditRequest: () => ({ ...open, state: 'approved' }),
    });
    await flush();
    await press(host, 'Open request');
    await flush();
    onCountChange.mockClear();
    await pressLabel(must(dialogOf(host, 'Requests'), 'window'), 'Approve the request for Dana Levi');
    await flush();
    await press(must(dialogOf(host, 'Approve the Request'), 'd'), 'Approve');
    await flush();
    expect(onCountChange).toHaveBeenCalled();
  });

  it('opening an unread notice shows it and marks it read, once, then asks for the count', async () => {
    const n = notice('n1', '2026-11-10T09:00:00Z');
    const { host, call, onCountChange } = mount({
      activity: () => page([noticeItem(n)]),
      markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-10T11:00:00Z' }),
    });
    await flush();
    await click(host.querySelector('[data-notification="n1"]'));
    await flush();
    expect(call).toHaveBeenCalledWith('markNotificationRead', 'b1', 'manager', 'n1', { idempotencyKey: expect.any(String) });
    expect(onCountChange).toHaveBeenCalled();
    expect(host.textContent).toContain('Body n1');
    expect(host.querySelector('[data-notification="n1"]')?.hasAttribute('data-unread')).toBe(false);
  });

  it('an already read notice is not marked again', async () => {
    const n = notice('n1', '2026-11-10T09:00:00Z', { read_at: '2026-11-10T09:30:00Z' });
    const { host, call } = mount({ activity: () => page([noticeItem(n)]) });
    await flush();
    await click(host.querySelector('[data-notification="n1"]'));
    await flush();
    expect(calls(call, 'markNotificationRead')).toHaveLength(0);
  });

  it('a staff contact notice shows like any other and opens nothing', async () => {
    const n = notice('n7', '2026-11-10T09:00:00Z', { kind: 'account', target: { kind: 'staff', id: 's1' } });
    const open = vi.fn();
    const { host } = mount({ activity: () => page([noticeItem(n)]), markNotificationRead: (_b, _r, id) => ({ id, read_at: 'x' }) }, { onOpenTarget: open });
    await flush();
    await click(host.querySelector('[data-notification="n7"]'));
    await flush();
    expect(host.querySelector('[data-detail="n7"]')).not.toBeNull();
    expect(host.querySelector('[data-detail="n7"] button')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it('a notice about a request the feed did not fold shows Open request, and an unavailable request says so', async () => {
    const n = notice('n3', '2026-11-10T09:00:00Z', { kind: 'credit_request_opened', target: { kind: 'credit_request', id: 'r9' } });
    const { host } = mount({ activity: () => page([noticeItem(n)]), markNotificationRead: (_b, _r, id) => ({ id, read_at: 'x' }) });
    await flush();
    await click(host.querySelector('[data-notification="n3"]'));
    await flush();
    await press(host, 'Open request');
    await flush();
    expect(must(dialogOf(host, 'Requests'), 'window').textContent).toContain('This request is not available.');
  });
});

describe('a clicked Windows notification', () => {
  const requestNotice = notice('n9', '2026-11-01T09:00:00Z', { kind: 'credit_request_opened', target: { kind: 'credit_request', id: 'r1' } });

  it('for a request notice that is not on the loaded page opens that request in its window and marks the notice read', async () => {
    const open = req();
    const { host, call, onCountChange } = mount(
      {
        activity: () => page([noticeItem(notice('n1', '2026-11-10T09:00:00Z'))]),
        notification: () => requestNotice,
        creditRequest: () => open,
        markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-10T11:00:00Z' }),
      },
      { openId: 'n9' },
    );
    await flush();
    expect(calls(call, 'notification')[0]!.slice(0, 4)).toEqual(['notification', 'b1', 'manager', 'n9']);
    expect(calls(call, 'creditRequest')[0]!.slice(0, 4)).toEqual(['creditRequest', 'b1', 'r1', 'manager']);
    expect(must(dialogOf(host, 'Requests'), 'window').textContent).toContain('Dana Levi');
    expect(calls(call, 'markNotificationRead').map((c) => c[3])).toEqual(['n9']);
    expect(onCountChange).toHaveBeenCalled();
  });

  it('for another notice shows it as the inbox did, and reads the loaded one without a second fetch', async () => {
    const n9 = notice('n9', '2026-11-10T10:00:00Z');
    const loaded = notice('n1', '2026-11-10T09:00:00Z');
    const { host, call } = mount(
      {
        activity: () => page([noticeItem(loaded)]),
        notification: () => n9,
        markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-10T11:00:00Z' }),
      },
      { openId: 'n9' },
    );
    await flush();
    expect(host.querySelector('[data-detail="n9"]')).not.toBeNull();
    expect(host.textContent).toContain('Body n9');
    expect(dialogOf(host, 'Requests')).toBeNull();
    expect(calls(call, 'markNotificationRead').map((c) => c[3])).toEqual(['n9']);
    cleanup();
    const again = mount({ activity: () => page([noticeItem(loaded)]), markNotificationRead: (_b, _r, id) => ({ id, read_at: 'x' }) }, { openId: 'n1' });
    await flush();
    expect(again.host.querySelector('[data-detail="n1"]')).not.toBeNull();
    expect(calls(again.call, 'notification')).toHaveLength(0);
  });
});
