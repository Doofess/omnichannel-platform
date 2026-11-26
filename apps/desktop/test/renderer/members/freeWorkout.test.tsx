import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, problem, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, expectStarred, labelText, click, render, stubMatchMedia, typeInto } from '../helpers';

// A free workout on the member page: a manager gives it, a trainer asks for it (plan 34, D308; the phone's FreeWorkoutSheet).
beforeEach(() => {
  stubMatchMedia(() => false);
  // Tuesday 20 Oct 2026; only Date is faked so timers stay real.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const GIVE = ['credits.grant_free_workout'];
const ASK = ['credits.request_free_workout'];
const partner = { member_id: 'M3', display_name: 'Dalia Linked' };

type Role = 'manager' | 'trainer' | 'receptionist';

function mount(role: Role, permissions: string[], over: () => Partial<Member> = () => ({}), handlers: Record<string, Handler> = {}) {
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', ...over() }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    giveFreeWorkout: () => ({ package: {}, member: member({ id: 'M1', version: 4 }) }),
    requestFreeWorkout: () => ({ id: 'R1' }),
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId="S1" selectedId="M1" powers={requestPowers(permissions)} />
    </Providers>,
  );
  return { host, call };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const field = (scope: ParentNode, label: string) => {
  const l = [...scope.querySelectorAll('label')].find((x) => labelText(x) === label);
  return must(l?.control as HTMLInputElement | null | undefined, `field ${label}`);
};
async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function open(host: ParentNode, title: string, button: string) {
  await flush();
  await press(host, button);
  await flush();
  return dlg(host, title);
}
const chips = (d: ParentNode) => [...d.querySelectorAll<HTMLElement>('[data-kind]')].map((c) => c.dataset.kind);

describe('who sees the free workout button', () => {
  it('a manager sees Free workout, a trainer sees Request a free workout, a role with neither sees neither', async () => {
    const m = mount('manager', GIVE);
    await flush();
    expect(buttonByText(m.host, 'Free session')).not.toBeNull();
    expect(buttonByText(m.host, 'Request a free session')).toBeNull();
    cleanup();
    const t = mount('trainer', ASK);
    await flush();
    expect(buttonByText(t.host, 'Request a free session')).not.toBeNull();
    expect(buttonByText(t.host, 'Free session')).toBeNull();
    cleanup();
    const r = mount('receptionist', []);
    await flush();
    expect(buttonByText(r.host, 'Request a free session')).toBeNull();
    expect(buttonByText(r.host, 'Free session')).toBeNull();
  });

  it('both show for an inactive member and for a member with no trainer', async () => {
    const m = mount('manager', GIVE, () => ({ active: false, bookable: false, assigned_trainer: null }));
    await flush();
    expect(buttonByText(m.host, 'Free session')).not.toBeNull();
    cleanup();
    const t = mount('trainer', ASK, () => ({ active: false, bookable: false, assigned_trainer: null }));
    await flush();
    expect(buttonByText(t.host, 'Request a free session')).not.toBeNull();
  });
});

describe('give', () => {
  it('offers the couples kind only while the member has a partner', async () => {
    const a = mount('manager', GIVE);
    expect(chips(await open(a.host, 'Free Session', 'Free session'))).toEqual(['personal']);
    cleanup();
    const b = mount('manager', GIVE, () => ({ partner, couple_id: 'c1' }));
    expect(chips(await open(b.host, 'Free Session', 'Free session'))).toEqual(['personal', 'couples']);
  });

  it('a blank reason shows the error and sends nothing', async () => {
    const { host, call } = mount('manager', GIVE);
    const d = await open(host, 'Free Session', 'Free session');
    await press(d, 'Add');
    expect(d.textContent).toContain('Please write a reason');
    expect(dialogOf(host, 'Add a Free Session')).toBeNull();
    expect(calls(call, 'giveFreeWorkout')).toHaveLength(0);
  });

  it('stars the reason (D503)', async () => {
    const { host } = mount('manager', GIVE);
    const d = await open(host, 'Free Session', 'Free session');
    expectStarred(d.querySelector('textarea'));
  });

  it('asks in a centred window naming the member, then sends kind, reason and the member version, and ends with the summary', async () => {
    const { host, call } = mount('manager', GIVE);
    const d = await open(host, 'Free Session', 'Free session');
    await typeArea(d.querySelector('textarea'), 'Make-up for a cancelled class');
    await press(d, 'Add');
    const c = dlg(host, 'Add a Free Session');
    expect(c.textContent).toContain('A free session for Dana Levi.');
    expect(calls(call, 'giveFreeWorkout')).toHaveLength(0);
    const before = calls(call, 'member').length;
    await press(c, 'Add');
    await flush();
    expect(calls(call, 'giveFreeWorkout')[0]!.slice(1, 5)).toEqual([
      'b1',
      'M1',
      { kind: 'personal', reason: 'Make-up for a cancelled class', expected_member_version: 3 },
      'manager',
    ]);
    expect(dialogOf(host, 'Add a Free Session')).toBeNull();
    expect(dialogOf(host, 'Free Session')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(dlg(host, 'Free session added')).not.toBeNull();
  });

  it('couples names both partners and sends kind couples', async () => {
    const { host, call } = mount('manager', GIVE, () => ({ partner, couple_id: 'c1' }));
    const d = await open(host, 'Free Session', 'Free session');
    await click(must(d.querySelector('[data-kind="couples"]'), 'couples chip'));
    await typeArea(d.querySelector('textarea'), 'Anniversary');
    await press(d, 'Add');
    const c = dlg(host, 'Add a Free Session');
    expect(c.textContent).toContain('A couples free session for Dana Levi and Dalia Linked.');
    await press(c, 'Add');
    await flush();
    expect(calls(call, 'giveFreeWorkout')[0]![3]).toEqual({ kind: 'couples', reason: 'Anniversary', expected_member_version: 3 });
  });

  it('sends expires_on only when the expiry is set, and refuses a past date', async () => {
    const { host, call } = mount('manager', GIVE);
    const d = await open(host, 'Free Session', 'Free session');
    await typeArea(d.querySelector('textarea'), 'Goodwill');
    await click(field(d, 'No expiry'));
    await typeInto(field(d, 'Valid until'), '2026-10-19');
    await press(d, 'Add');
    expect(d.querySelector('.field-error')?.textContent).toBe('The expiry cannot be before today');
    expect(dialogOf(host, 'Add a Free Session')).toBeNull();
    await typeInto(field(d, 'Valid until'), '2026-12-31');
    await press(d, 'Add');
    await press(dlg(host, 'Add a Free Session'), 'Add');
    await flush();
    expect(calls(call, 'giveFreeWorkout')[0]![3]).toEqual({ kind: 'personal', reason: 'Goodwill', expires_on: '2026-12-31', expected_member_version: 3 });
  });

  it('COUPLE_REQUIRED shows in the window and reloads; the couples chip goes and personal is selected', async () => {
    let linked = true;
    const { host, call } = mount('manager', GIVE, () => (linked ? { partner, couple_id: 'c1' } : {}), {
      giveFreeWorkout: () => {
        linked = false;
        return problem('COUPLE_REQUIRED');
      },
    });
    const d = await open(host, 'Free Session', 'Free session');
    await click(must(d.querySelector('[data-kind="couples"]'), 'couples chip'));
    await typeArea(d.querySelector('textarea'), 'Anniversary');
    await press(d, 'Add');
    const before = calls(call, 'member').length;
    await press(dlg(host, 'Add a Free Session'), 'Add');
    await flush();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    // The confirmation closes: the person is back on the form, with the error, and nothing more is sent without a new confirm.
    expect(dialogOf(host, 'Add a Free Session')).toBeNull();
    expect(d.querySelector('[role="alert"]')).not.toBeNull();
    expect(chips(d)).toEqual(['personal']);
    expect(d.querySelector('[data-kind="personal"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(calls(call, 'giveFreeWorkout')).toHaveLength(1);
  });

  it('VERSION_CONFLICT reloads, and the next Confirm sends the new version', async () => {
    let version = 3;
    let n = 0;
    const { host, call } = mount('manager', GIVE, () => ({ version }), {
      giveFreeWorkout: () => {
        if (++n === 1) {
          version = 9;
          return problem('VERSION_CONFLICT', { currentVersion: 9 });
        }
        return { package: {}, member: member({ id: 'M1', version: 10 }) };
      },
    });
    const d = await open(host, 'Free Session', 'Free session');
    await typeArea(d.querySelector('textarea'), 'Goodwill');
    await press(d, 'Add');
    await press(dlg(host, 'Add a Free Session'), 'Add');
    await flush();
    expect(calls(call, 'giveFreeWorkout')).toHaveLength(1);
    await press(dlg(host, 'Add a Free Session'), 'Add');
    await flush();
    expect(calls(call, 'giveFreeWorkout')[1]![3]).toMatchObject({ expected_member_version: 9 });
  });
});

describe('ask', () => {
  it('has no expiry input and no confirmation window; Send request sends a personal request and says so', async () => {
    const { host, call } = mount('trainer', ASK);
    const d = await open(host, 'Request a Free Session', 'Request a free session');
    expect(d.textContent).not.toContain('No expiry');
    await typeArea(d.querySelector('textarea'), 'Missed a session through our error');
    await press(d, 'Send request');
    await flush();
    expect(dialogOf(host, 'Add a Free Session')).toBeNull();
    expect(calls(call, 'requestFreeWorkout')[0]!.slice(1, 5)).toEqual(['b1', 'M1', { kind: 'personal', reason: 'Missed a session through our error' }, 'trainer']);
    expect(dlg(host, 'Request sent')).not.toBeNull();
  });
});
