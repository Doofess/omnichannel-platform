// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { CreditRequest } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import { App } from '../../src/renderer/app/App';
import { Providers } from '../../src/renderer/app/Providers';
import { InboxPage } from '../../src/renderer/inbox/InboxPage';
import { useOpenRequests } from '../../src/renderer/requests/useRequests';
import { RequestRow } from '../../src/renderer/requests/RequestRow';
import { RequestsPage } from '../../src/renderer/requests/RequestsPage';
import { dana, installAuth, okResult } from './auth/fakeAuth';
import { dialogOf, en, must } from './appointments/bookFixtures';
import { installApi, flush, type Handler } from './calendar/fakeApi';
import { buttonByText, cleanup, click, flush as flushN, pasteInto, render, setNavigatorLanguage, stubMatchMedia, typeInto } from './helpers';

// Ages are whole Asia/Jerusalem calendar days, so the clock is pinned (12:00 Jerusalem, no DST change near it).
// Only Date is faked: Temporal.Now reads it, and real timers keep the query flushes working.
const NOW = '2026-11-10T10:00:00Z';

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
const VICE = ['requests.decide_free_workout', 'credits.grant_free_workout'];
const RECEPTIONIST = ['credits.request_free_workout'];
const TRAINER = ['credits.request_free_workout', 'credits.request_no_charge'];

// Module-level fixtures are built before beforeEach pins the clock, so count back from NOW, not from the live clock.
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

const R_FREE = req({ id: 'r1', created_at: ago(72) });
const R_NOCHARGE = req({
  id: 'r2',
  kind: 'no_charge_cancel',
  member: { member_id: 'M2', display_name: 'Noa Cohen' },
  workout_kind: null,
  appointment: { id: 'A1', starts_at: '2026-11-03T16:00:00Z', kind: 'personal' },
  reason: 'Cancelled by the gym',
  created_at: ago(24),
});
const R_OWN = req({
  id: 'r3',
  member: { member_id: 'M3', display_name: 'Omer Bar' },
  requested_by: { staff_id: 'S1', display_name: 'Me Myself' },
  requested_role: 'receptionist',
  reason: 'Welcome gift',
  created_at: ago(1),
});

type Query = { state?: string } | undefined;
const stateOf = (q: unknown) => (q as Query)?.state ?? 'open';

function store(initial: CreditRequest[]) {
  const rows = [...initial];
  const handlers: Record<string, Handler> = {
    creditRequests: (_b, _r, q) => rows.filter((r) => r.state === stateOf(q)),
    creditRequest: (_b, id) => rows.find((r) => r.id === id) ?? { ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } },
  };
  return { rows, handlers };
}

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Providers me={en}>{ui}</Providers>
  </QueryClientProvider>
);

function mountPage(role: 'manager' | 'receptionist' | 'trainer', perms: string[], rows: CreditRequest[], extra: Record<string, Handler> = {}, ownStaffId = 'S1') {
  const s = store(rows);
  const call = installApi({ ...s.handlers, ...extra });
  const host = render(wrap(<RequestsPage branchId="b1" role={role} powers={requestPowers(perms)} ownStaffId={ownStaffId} />));
  return { host, call, rows: s.rows };
}

const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const card = (host: ParentNode, id: string) => must(host.querySelector<HTMLElement>(`[data-request="${id}"]`), `card ${id}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const byLabel = (scope: ParentNode, label: string) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const pressLabel = (scope: ParentNode, label: string) => click(must(byLabel(scope, label), `button ${label}`));
const approveFor = (name: string) => `Approve the request for ${name}`;
const rejectFor = (name: string) => `Reject the request for ${name}`;
const closed = { ok: false, problem: { status: 409, code: 'REQUEST_CLOSED', fieldErrors: [] } };
const idsIn = (scope: ParentNode) => [...scope.querySelectorAll('[data-request]')].map((e) => e.getAttribute('data-request'));

async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('list', () => {
  it('the_title_carries_the_seal_check_icon_D437', async () => {
    const { host } = mountPage('manager', MANAGER, [R_OWN]);
    await flush();
    expect(host.querySelector('h1 > svg[data-icon="seal-check"]')).not.toBeNull();
  });

  it('open rows oldest first with kind, member, requester, age and reason', async () => {
    const { host } = mountPage('manager', MANAGER, [R_OWN, R_NOCHARGE, R_FREE]);
    await flush();
    expect(idsIn(must(host.querySelector('[data-section="open"]'), 'open'))).toEqual(['r1', 'r2', 'r3']);
    const c = card(host, 'r1');
    expect(c.textContent).toContain('Free Session');
    expect(c.textContent).toContain('Dana Levi');
    expect(c.textContent).toContain('Requested by Ron Trainer');
    expect(c.querySelector('.rq-age')!.getAttribute('aria-label')).toBe('Open 3 days');
    expect(c.textContent).toContain('Missed a session because of an injury');
    expect(card(host, 'r2').querySelector('.rq-age')!.getAttribute('aria-label')).toBe('Opened yesterday');
    expect(card(host, 'r3').querySelector('.rq-age')!.getAttribute('aria-label')).toBe('Opened today');
  });

  it('the age is an hourglass with a short text and its long phrase for a screen reader (S27)', async () => {
    const { host } = mountPage('manager', MANAGER, [R_OWN, R_NOCHARGE, R_FREE]);
    await flush();
    for (const [id, short] of [['r1', '3 days'], ['r2', 'Yesterday'], ['r3', 'Today']] as const) {
      const age = must(card(host, id).querySelector<HTMLElement>('.rq-age'), `age ${id}`);
      expect(age.getAttribute('role')).toBe('img');
      expect(age.textContent).toBe(short);
      expect(age.querySelector('[data-testid="request-age-icon"]')).not.toBeNull();
      expect(age.querySelector('[data-icon="hourglass-medium"]')).not.toBeNull();
    }
  });

  it('a decided card has no age', async () => {
    const { host } = mountPage('manager', MANAGER, [req({ id: 'd1', state: 'approved', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(5) })]);
    await flush();
    await click(must(host.querySelector('.rq-row'), 'row'));
    await flush();
    expect(must(dialogOf(host, 'Requests'), 'window').querySelector('.rq-age')).toBeNull();
  });

  it('a couples row names both partners', async () => {
    const { host } = mountPage('manager', MANAGER, [req({ partner: { member_id: 'M9', display_name: 'Yael Dan' }, workout_kind: 'couples' })]);
    await flush();
    expect(host.textContent).toContain('Couples Free Session');
    expect(host.textContent).toContain('Dana Levi');
    expect(host.textContent).toContain('Yael Dan');
    expect(byLabel(host, approveFor('Dana Levi + Yael Dan'))).not.toBeNull();
    expect(byLabel(host, rejectFor('Dana Levi + Yael Dan'))).not.toBeNull();
  });

  it('the muted line joins who asked and the cancelled session; without a session it is who asked alone', async () => {
    const credit = req({ id: 'c1', kind: 'no_charge_cancel', workout_kind: null, appointment: { id: 'A1', starts_at: '2026-11-03T16:00:00Z', kind: 'personal' } });
    const credit2 = req({ id: 'c2', kind: 'no_charge_cancel', workout_kind: null, appointment: null });
    const { host } = mountPage('manager', MANAGER, [R_FREE, credit, credit2]);
    await flush();
    const metaOf = (id: string) => [...card(host, id).querySelectorAll('.rq-meta')].map((e) => e.textContent);
    expect(metaOf('r1')).toEqual(['Requested by Ron Trainer']);
    expect(metaOf('c2')).toEqual(['Requested by Ron Trainer']);
    expect(metaOf('c1')).toHaveLength(1);
    expect(metaOf('c1')[0]).toMatch(/^Requested by Ron Trainer · Cancelled session: .*18:00/);
  });

  it('an open card the viewer may decide has round Approve and Reject buttons with screen-reader names only (S14)', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE]);
    await flush();
    const c = card(host, 'r1');
    for (const label of [approveFor('Dana Levi'), rejectFor('Dana Levi')]) {
      const b = must(byLabel(c, label), label);
      expect(b.classList.contains('btn-round')).toBe(true);
      expect(b.textContent).toBe('');
      expect(b.hasAttribute('title')).toBe(false);
    }
    expect(byLabel(c, approveFor('Dana Levi'))!.classList.contains('btn-primary')).toBe(true);
    expect(buttonByText(c, 'Approve')).toBeNull();
    expect(buttonByText(c, 'Reject')).toBeNull();
    expect(must(c.querySelector('.rq-who'), 'who').contains(byLabel(c, approveFor('Dana Levi')))).toBe(true);
    await pressLabel(c, approveFor('Dana Levi'));
    await flush();
    expect(dialogOf(host, 'Approve the Request')).not.toBeNull();
    expect(calls(call, 'approveCreditRequest')).toHaveLength(0);
  });

  it('the round Reject opens the reject window', async () => {
    const { host } = mountPage('manager', MANAGER, [R_FREE]);
    await flush();
    await pressLabel(card(host, 'r1'), rejectFor('Dana Levi'));
    await flush();
    expect(dialogOf(host, 'Reject the Request')).not.toBeNull();
  });

  it('in Hebrew the card and the row use the Hebrew texts', async () => {
    const approved = req({ id: 'd1', state: 'approved', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(5) });
    const s = store([R_FREE, approved]);
    installApi(s.handlers);
    const host = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Providers me={{ language: 'he', form_of_address: null }}>
          <RequestsPage branchId="b1" role="manager" powers={requestPowers(MANAGER)} ownStaffId="S1" />
        </Providers>
      </QueryClientProvider>,
    );
    await flush();
    const c = card(host, 'r1');
    expect(must(c.querySelector('.rq-age'), 'age').textContent).toBe('3 ימים');
    expect(byLabel(c, 'אישור הבקשה עבור Dana Levi')).not.toBeNull();
    expect(byLabel(c, 'דחיית הבקשה עבור Dana Levi')).not.toBeNull();
    const row = must(host.querySelector('.rq-row'), 'row');
    expect(row.textContent).toContain('אושרה');
    expect(row.textContent).toContain('אימון מתנה · Dana Levi');
  });

  it('a no-charge row shows the session in Jerusalem time', async () => {
    const { host } = mountPage('manager', MANAGER, [R_NOCHARGE]);
    await flush();
    const c = card(host, 'r2');
    expect(c.textContent).toContain('Session Credit Return');
    expect(c.textContent).toContain('Cancelled session:');
    expect(c.textContent).toContain('18:00');
  });

  it('recent decisions are one-row buttons with kind, name and the state word, not cards (S14)', async () => {
    const approved = req({ id: 'd1', state: 'approved', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(5) });
    const rejected = req({ id: 'd2', state: 'rejected', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(2), decision_note: 'Not eligible' });
    const { host } = mountPage('manager', MANAGER, [approved, rejected]);
    await flush();
    const recent = must(host.querySelector<HTMLElement>('[data-section="recent"]'), 'recent');
    expect(idsIn(recent)).toEqual(['d2', 'd1']);
    expect(recent.querySelectorAll('.rq-card')).toHaveLength(0);
    const rows = [...recent.querySelectorAll<HTMLButtonElement>('button.rq-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('.rq-row-what')!.textContent).toBe('Free Session · Dana Levi');
    expect(rows[0]!.querySelector('.rq-state')!.textContent).toBe('Rejected');
    expect(rows[1]!.querySelector('.rq-state')!.textContent).toBe('Approved');
    expect(recent.textContent).not.toContain('Decided by');
  });

  it('a recent row opens the request window with the full read-only card and closing returns to the page (S14)', async () => {
    const rejected = req({ id: 'd2', state: 'rejected', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(2), decision_note: 'Not eligible' });
    const { host, call } = mountPage('manager', MANAGER, [rejected]);
    await flush();
    await click(must(host.querySelector('.rq-row'), 'row'));
    await flush();
    expect(calls(call, 'creditRequest')[0]!.slice(0, 4)).toEqual(['creditRequest', 'b1', 'd2', 'manager']);
    const w = must(dialogOf(host, 'Requests'), 'window');
    expect(w.textContent).toContain('Missed a session because of an injury');
    expect(w.textContent).toContain('Decided by Mia Boss');
    expect(w.textContent).toContain('Not eligible');
    expect(w.querySelectorAll('button[aria-label]')).toHaveLength(0);
    await press(w, 'Close');
    await flush();
    expect(dialogOf(host, 'Requests')).toBeNull();
    expect(host.querySelector('.rq-row')).not.toBeNull();
  });

  // The page's recent list reads approved and rejected only, so a withdrawn row is checked on the component.
  it('a withdrawn request shows Withdrawn in its row and opens like the others', async () => {
    const onOpen = vi.fn();
    const host = render(wrap(<RequestRow request={req({ id: 'w1', state: 'withdrawn', decided_at: ago(2) })} onOpen={onOpen} />));
    expect(must(host.querySelector('.rq-row .rq-state'), 'state').textContent).toBe('Withdrawn');
    await click(host.querySelector('.rq-row'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  // jsdom lays nothing out, so this checks the attribute only; a style that forced a direction on these lines would not fail it.
  it('the typed reason and decision note take their direction from their own text (S11, D519)', async () => {
    // Typed text stays as written: a Hebrew note in the English page lays out right to left, as a tour's cancel note does.
    const rejected = req({
      id: 'd3',
      state: 'rejected',
      reason: 'חידוש מנוי',
      decided_by: { staff_id: 'S3', display_name: 'Mia Boss' },
      decided_at: ago(2),
      decision_note: 'לא בתקופה זו',
    });
    const { host } = mountPage('manager', MANAGER, [rejected]);
    await flush();
    await click(must(host.querySelector('.rq-row'), 'row'));
    await flush();
    const c = card(must(dialogOf(host, 'Requests'), 'window'), 'd3');
    expect(must(c.querySelector('.rq-reason'), 'reason').getAttribute('dir')).toBe('auto');
    expect(must(c.querySelector('.rq-note'), 'note').getAttribute('dir')).toBe('auto');
    expect(must(c.querySelector('.rq-reason'), 'reason').textContent).toBe('חידוש מנוי');
    expect(must(c.querySelector('.rq-note'), 'note').textContent).toBe('לא בתקופה זו');
  });

  it('an empty open list shows the empty text', async () => {
    const { host } = mountPage('manager', MANAGER, []);
    await flush();
    expect(host.textContent).toContain('No open requests.');
  });
});

describe('rules on rows', () => {
  it('a manager approves or rejects another person row; an own row shows Your request and neither', async () => {
    const { host } = mountPage('manager', MANAGER, [R_FREE, R_OWN]);
    await flush();
    expect(byLabel(card(host, 'r1'), approveFor('Dana Levi'))).not.toBeNull();
    expect(byLabel(card(host, 'r1'), rejectFor('Dana Levi'))).not.toBeNull();
    expect(card(host, 'r3').textContent).toContain('Your request');
    expect(card(host, 'r3').querySelectorAll('.btn-round')).toHaveLength(0);
    expect(card(host, 'r3').querySelectorAll('button')).toHaveLength(0);
  });

  it('a vice manager gets no buttons on a no-charge row', async () => {
    const { host } = mountPage('manager', VICE, [R_NOCHARGE]);
    await flush();
    expect(card(host, 'r2').querySelectorAll('button')).toHaveLength(0);
  });

  it('withdraw shows on an own open row in the filing role only', async () => {
    const a = mountPage('receptionist', RECEPTIONIST, [R_OWN]);
    await flush();
    expect(buttonByText(card(a.host, 'r3'), 'Withdraw')).not.toBeNull();
    expect(card(a.host, 'r3').textContent).toContain('Your request');
    expect(card(a.host, 'r3').querySelectorAll('.btn-round')).toHaveLength(0);
    cleanup();
    const b = mountPage('trainer', TRAINER, [R_OWN]);
    await flush();
    expect(buttonByText(card(b.host, 'r3'), 'Withdraw')).toBeNull();
    expect(card(b.host, 'r3').textContent).toContain('Your request');
  });
});

describe('approve', () => {
  const open = async (host: ParentNode, id = 'r1', name = 'Dana Levi') => {
    await pressLabel(card(host, id), approveFor(name));
    await flush();
  };

  it('opens a centred window naming the member and sends nothing before Confirm', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE]);
    await flush();
    await open(host);
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    expect(d.textContent).toContain('A free session will be added for Dana Levi.');
    expect(calls(call, 'approveCreditRequest')).toHaveLength(0);
  });

  it('Confirm sends the version and no note by default', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], { approveCreditRequest: () => ({ ...R_FREE, state: 'approved' }) });
    await flush();
    await open(host);
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await press(d, 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[0]!.slice(0, 5)).toEqual(['approveCreditRequest', 'b1', 'r1', { expected_version: 1 }, 'manager']);
  });

  it('sends the note, and an expiry date when no expiry is unchecked', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], { approveCreditRequest: () => ({ ...R_FREE, state: 'approved' }) });
    await flush();
    await open(host);
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await typeArea(d.querySelector('textarea'), 'ok');
    await click(d.querySelector('input[type="checkbox"]'));
    await typeInto(d.querySelector('input[type="date"]'), '2099-01-01');
    await press(d, 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[0]![3]).toEqual({ expected_version: 1, note: 'ok', expires_on: '2099-01-01' });
  });

  it('a past expiry date shows the message and sends nothing', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE]);
    await flush();
    await open(host);
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await click(d.querySelector('input[type="checkbox"]'));
    await typeInto(d.querySelector('input[type="date"]'), '2020-01-01');
    await press(d, 'Approve');
    await flush();
    expect(d.querySelector('.field-error')).not.toBeNull();
    expect(calls(call, 'approveCreditRequest')).toHaveLength(0);
  });

  it('a no-charge approval has no expiry input and no expires_on', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_NOCHARGE], { approveCreditRequest: () => ({ ...R_NOCHARGE, state: 'approved' }) });
    await flush();
    await open(host, 'r2', 'Noa Cohen');
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    expect(d.querySelector('input[type="date"]')).toBeNull();
    expect(d.querySelector('input[type="checkbox"]')).toBeNull();
    expect(d.textContent).toContain("Noa Cohen's session credit will go back to the package.");
    await press(d, 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[0]![3]).toEqual({ expected_version: 1 });
  });

  it('success closes the window, says so and reloads', async () => {
    let gone = false;
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], {
      approveCreditRequest: () => {
        gone = true;
        return { ...R_FREE, state: 'approved' };
      },
      creditRequests: (_b, _r, q) => (stateOf(q) === 'open' && !gone ? [R_FREE] : []),
    });
    await flush();
    const before = calls(call, 'creditRequests').length;
    await open(host);
    await press(must(dialogOf(host, 'Approve the Request'), 'dialog'), 'Approve');
    await flush();
    expect(dialogOf(host, 'Approve the Request')).toBeNull();
    expect(dialogOf(host, 'Request approved')).not.toBeNull();
    expect(calls(call, 'creditRequests').length).toBeGreaterThan(before);
    expect(host.querySelector('[data-request="r1"]')).toBeNull();
  });
});

describe('reject and withdraw', () => {
  it('reject sends its note and says so', async () => {
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], { rejectCreditRequest: () => ({ ...R_FREE, state: 'rejected' }) });
    await flush();
    await pressLabel(card(host, 'r1'), rejectFor('Dana Levi'));
    await flush();
    const d = must(dialogOf(host, 'Reject the Request'), 'dialog');
    expect(d.textContent).toContain('No session credit will be added or returned.');
    await typeArea(d.querySelector('textarea'), 'not eligible');
    await press(d, 'Reject');
    await flush();
    expect(calls(call, 'rejectCreditRequest')[0]!.slice(0, 5)).toEqual(['rejectCreditRequest', 'b1', 'r1', { expected_version: 1, note: 'not eligible' }, 'manager']);
    expect(dialogOf(host, 'Request rejected')).not.toBeNull();
  });

  it('withdraw has no note field and sends only the version', async () => {
    const { host, call } = mountPage('receptionist', RECEPTIONIST, [R_OWN], { withdrawCreditRequest: () => ({ ...R_OWN, state: 'withdrawn' }) });
    await flush();
    await press(card(host, 'r3'), 'Withdraw');
    await flush();
    const d = must(dialogOf(host, 'Withdraw the Request'), 'dialog');
    expect(d.querySelector('textarea')).toBeNull();
    await press(d, 'Withdraw');
    await flush();
    expect(calls(call, 'withdrawCreditRequest')[0]!.slice(0, 5)).toEqual(['withdrawCreditRequest', 'b1', 'r3', { expected_version: 1 }, 'receptionist']);
    expect(dialogOf(host, 'Request withdrawn')).not.toBeNull();
  });
});

describe('races', () => {
  it('REQUEST_CLOSED shows the text, turns Confirm off and the row leaves the open list', async () => {
    let gone = false;
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], {
      approveCreditRequest: () => {
        gone = true;
        return closed;
      },
      creditRequests: (_b, _r, q) => (stateOf(q) === 'open' && !gone ? [R_FREE] : []),
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi'));
    await flush();
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    const before = calls(call, 'creditRequests').length;
    await press(d, 'Approve');
    await flush();
    expect(d.textContent).toContain('The request is no longer open.');
    expect(buttonByText(d, 'Approve')!.disabled).toBe(true);
    expect(calls(call, 'creditRequests').length).toBeGreaterThan(before);
    expect(host.querySelector('[data-section="open"] [data-request="r1"]')).toBeNull();
  });

  it('the row the winner approved shows under Recent decisions with the winner name after the loser is told it is closed', async () => {
    const won = { ...R_FREE, state: 'approved', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decided_at: ago(1) } as CreditRequest;
    let gone = false;
    const { host } = mountPage('manager', MANAGER, [R_FREE], {
      approveCreditRequest: () => {
        gone = true;
        return closed;
      },
      creditRequest: () => (gone ? won : R_FREE),
      creditRequests: (_b, _r, q) => {
        const s = stateOf(q);
        if (s === 'open') return gone ? [] : [R_FREE];
        if (s === 'approved') return gone ? [won] : [];
        return [];
      },
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi'));
    await flush();
    await press(must(dialogOf(host, 'Approve the Request'), 'dialog'), 'Approve');
    await flush();
    const recent = must(host.querySelector<HTMLElement>('[data-section="recent"]'), 'recent');
    expect(idsIn(recent)).toEqual(['r1']);
    await click(must(recent.querySelector('.rq-row'), 'row'));
    await flush();
    expect(must(dialogOf(host, 'Requests'), 'window').textContent).toContain('Decided by Mia Boss');
  });

  it('VERSION_CONFLICT reloads and the next Confirm sends the reloaded version', async () => {
    let version = 1;
    let n = 0;
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], {
      creditRequests: (_b, _r, q) => (stateOf(q) === 'open' ? [{ ...R_FREE, version }] : []),
      approveCreditRequest: () => {
        n += 1;
        if (n === 1) {
          version = 2;
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { ...R_FREE, state: 'approved' };
      },
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi'));
    await flush();
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await press(d, 'Approve');
    await flush();
    expect(d.isConnected).toBe(true);
    await press(d, 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[1]![3]).toEqual({ expected_version: 2 });
  });

  it('COUPLE_REQUIRED shows its text and the row stays open', async () => {
    const couples = req({ partner: { member_id: 'M9', display_name: 'Yael Dan' }, workout_kind: 'couples' });
    const { host } = mountPage('manager', MANAGER, [couples], {
      approveCreditRequest: () => ({ ok: false, problem: { status: 409, code: 'COUPLE_REQUIRED', fieldErrors: [] } }),
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi + Yael Dan'));
    await flush();
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    expect(d.textContent).toContain('A couples free session will be added for Dana Levi and Yael Dan.');
    await press(d, 'Approve');
    await flush();
    expect(d.textContent).toContain('Couples sessions are only for members linked as a couple.');
    expect(buttonByText(d, 'Approve')!.disabled).toBe(false);
    expect(host.querySelector('[data-section="open"] [data-request="r1"]')).not.toBeNull();
  });

  it('a network failure then a second press replays the same body with the same key', async () => {
    let n = 0;
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], {
      approveCreditRequest: () => {
        n += 1;
        return n === 1 ? { ok: false, network: true } : { ...R_FREE, state: 'approved' };
      },
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi'));
    await flush();
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await press(d, 'Approve');
    await flush();
    await press(d, 'Approve');
    await flush();
    const sent = calls(call, 'approveCreditRequest');
    expect(sent).toHaveLength(2);
    expect(sent[1]![3]).toEqual(sent[0]![3]);
    expect(sent[1]![5]).toEqual(sent[0]![5]);
    expect(sent[0]![5]).toEqual({ idempotencyKey: expect.any(String) });
    expect(dialogOf(host, 'Approve the Request')).toBeNull();
  });
});

describe('a failed background read', () => {
  it('keeps the open row, the window and Confirm, and a retry press replays the same key and body', async () => {
    let listFails = false;
    let n = 0;
    const { host, call } = mountPage('manager', MANAGER, [R_FREE], {
      creditRequests: (_b, _r, q) => (listFails ? { ok: false, network: true } : stateOf(q) === 'open' ? [R_FREE] : []),
      approveCreditRequest: () => {
        n += 1;
        return n === 1 ? { ok: false, network: true } : { ...R_FREE, state: 'approved' };
      },
    });
    await flush();
    await pressLabel(card(host, 'r1'), approveFor('Dana Levi'));
    await flush();
    const d = must(dialogOf(host, 'Approve the Request'), 'dialog');
    await press(d, 'Approve');
    await flush();
    listFails = true;
    const before = calls(call, 'creditRequests').length;
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await flush();
    expect(calls(call, 'creditRequests').length).toBeGreaterThan(before);
    expect(d.textContent).not.toContain('The request is no longer open.');
    expect(buttonByText(d, 'Approve')!.disabled).toBe(false);
    expect(host.querySelector('[data-section="open"] [data-request="r1"]')).not.toBeNull();
    await press(d, 'Approve');
    await flush();
    const sent = calls(call, 'approveCreditRequest');
    expect(sent).toHaveLength(2);
    expect(sent[1]![3]).toEqual(sent[0]![3]);
    expect(sent[1]![5]).toEqual(sent[0]![5]);
  });
});

describe('inbox', () => {
  const notice = (over: Record<string, unknown> = {}) => ({
    id: 'n1',
    kind: 'credit_request_opened',
    title: 'A request',
    body: 'Body',
    target: { kind: 'credit_request', id: 'r1' },
    created_at: '2026-11-03T10:00:00Z',
    read_at: '2026-11-03T10:01:00Z',
    ...over,
  });

  function mountInbox(items: ReturnType<typeof notice>[], rows: CreditRequest[], extra: Record<string, Handler> = {}, perms = MANAGER) {
    const s = store(rows);
    const call = installApi({
      ...s.handlers,
      notifications: () => ({ data: items, page: { has_more: false, next_cursor: null } }),
      notification: (_b, _r, id) => items.find((i) => i.id === id) ?? null,
      markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-03T10:02:00Z' }),
      ...extra,
    });
    const host = render(
      wrap(<InboxPage branchId="b1" role="manager" openId="n1" onOpenRequest={vi.fn()} requestPowers={requestPowers(perms)} ownStaffId="S1" />),
    );
    return { host, call };
  }

  it('shows Open request, which opens the window and reads the request', async () => {
    const { host, call } = mountInbox([notice()], [R_FREE]);
    await flush();
    await press(host, 'Open request');
    await flush();
    expect(calls(call, 'creditRequest')[0]!.slice(0, 4)).toEqual(['creditRequest', 'b1', 'r1', 'manager']);
    const w = must(dialogOf(host, 'Requests'), 'window');
    expect(w.textContent).toContain('Dana Levi');
  });

  it('an open row acts as in the list', async () => {
    const { host, call } = mountInbox([notice()], [R_FREE], { approveCreditRequest: () => ({ ...R_FREE, state: 'approved' }) });
    await flush();
    await press(host, 'Open request');
    await flush();
    await pressLabel(must(dialogOf(host, 'Requests'), 'window'), approveFor('Dana Levi'));
    await flush();
    await press(must(dialogOf(host, 'Approve the Request'), 'd'), 'Approve');
    await flush();
    expect(calls(call, 'approveCreditRequest')[0]![3]).toEqual({ expected_version: 1 });
  });

  it('a decision made in the window reads the shared open list again, so the badge count drops', async () => {
    const { host } = (() => {
      const items = [notice()];
      const s = store([R_FREE]);
      const rows = s.rows;
      installApi({
        ...s.handlers,
        notifications: () => ({ data: items, page: { has_more: false, next_cursor: null } }),
        notification: () => items[0],
        markNotificationRead: (_b, _r, id) => ({ id, read_at: '2026-11-03T10:02:00Z' }),
        approveCreditRequest: () => {
          rows[0] = { ...R_FREE, state: 'approved' };
          return rows[0];
        },
      });
      const powers = requestPowers(MANAGER);
      function Badge() {
        const { decidable } = useOpenRequests('b1', 'manager', powers, 'S1');
        return <span data-badge>{decidable}</span>;
      }
      return {
        host: render(
          wrap(
            <>
              <Badge />
              <InboxPage branchId="b1" role="manager" openId="n1" onOpenRequest={vi.fn()} requestPowers={powers} ownStaffId="S1" />
            </>,
          ),
        ),
      };
    })();
    await vi.waitFor(() => expect(host.querySelector('[data-badge]')!.textContent).toBe('1'));
    await press(host, 'Open request');
    await flush();
    await pressLabel(must(dialogOf(host, 'Requests'), 'window'), approveFor('Dana Levi'));
    await flush();
    await press(must(dialogOf(host, 'Approve the Request'), 'd'), 'Approve');
    await flush();
    expect(host.querySelector('[data-badge]')!.textContent).toBe('0');
  });

  it('a decided row is read-only with state, decider and note', async () => {
    const done = req({ state: 'approved', decided_by: { staff_id: 'S3', display_name: 'Mia Boss' }, decision_note: 'Fine', decided_at: ago(1) });
    const { host } = mountInbox([notice()], [done]);
    await flush();
    await press(host, 'Open request');
    await flush();
    const w = must(dialogOf(host, 'Requests'), 'window');
    expect(w.textContent).toContain('Approved');
    expect(w.textContent).toContain('Decided by Mia Boss');
    expect(w.textContent).toContain('Fine');
    expect(buttonByText(w, 'Approve')).toBeNull();
    expect(buttonByText(w, 'Reject')).toBeNull();
    expect(w.querySelectorAll('.btn-round')).toHaveLength(0);
  });

  it('NOT_FOUND shows that the request is not available', async () => {
    const { host } = mountInbox([notice()], []);
    await flush();
    await press(host, 'Open request');
    await flush();
    expect(must(dialogOf(host, 'Requests'), 'window').textContent).toContain('This request is not available.');
  });

  it('an appointment notice still shows no button', async () => {
    const { host } = mountInbox([notice({ target: { kind: 'appointment', id: 'a1' } })], []);
    await flush();
    expect(buttonByText(host, 'Open request')).toBeNull();
  });
});

describe('sidebar', () => {
  async function signedIn(roleName: string, perms: string[], rows: CreditRequest[]) {
    const s = store(rows);
    const call = installApi({
      ...s.handlers,
      me: () => ({
        account_id: 'acc-dana',
        account_version: 1,
        language: 'en',
        form_of_address: 'female',
        profile_completion_required: false,
        pin_set: true,
        branches: [
          { branch_id: 'b1', admission: 'admitted', staff_roles: [roleName], staff_id: 'S1', role_permissions: [{ role: roleName, permissions: perms }] },
        ],
        capabilities: [],
        passkey_enrollment_available: false,
      }),
      calendar: () => [],
      providers: () => [],
      observances: () => ({ observances: [] }),
      myCard: () => ({ card: { staff_id: 'S1' } }),
      notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
    });
    installAuth({}, [dana]);
    (window as unknown as { desktop: Record<string, unknown> }).desktop.inbox = {
      unreadCount: vi.fn().mockResolvedValue(okResult(0)),
      onOpen: vi.fn(() => () => {}),
    };
    const host = render(<App />);
    await flushN(5);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    await vi.waitFor(async () => {
      await flushN(1);
      if (!host.querySelector('nav')) throw new Error('not signed in yet');
    });
    return { host, call };
  }
  const nav = (host: ParentNode) => host.querySelector('nav')!.textContent ?? '';

  it('a vice manager sees Requests', async () => {
    const { host } = await signedIn('manager', VICE, [R_FREE]);
    expect(nav(host)).toContain('Requests');
  });

  it('a receptionist sees Requests and no badge for their own rows', async () => {
    const { host } = await signedIn('receptionist', RECEPTIONIST, [R_OWN]);
    await vi.waitFor(() => expect(nav(host)).toContain('Requests'));
    await flushN(3);
    expect(host.querySelector('nav [aria-label$="open"]')).toBeNull();
  });

  it('a role with none of the four permissions has no section and no call', async () => {
    const { host, call } = await signedIn('consultant', ['members.couples'], [R_FREE]);
    await flushN(3);
    expect(nav(host)).not.toContain('Requests');
    expect(calls(call, 'creditRequests')).toHaveLength(0);
  });

  it('the badge counts the open rows the role may decide', async () => {
    const { host } = await signedIn('manager', MANAGER, [R_FREE, R_NOCHARGE, R_OWN]);
    await vi.waitFor(() => expect(host.querySelector('nav [aria-label="2 open"]')).not.toBeNull());
  });
});
