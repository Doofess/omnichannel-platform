import { powersOf } from '../powers';
import { act } from 'react';
import { Temporal } from 'temporal-polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { he } from '../calendar/dragFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, expectNotStarred, expectStarred, labelText, click, render, stubMatchMedia, typeCapped, typeInto } from '../helpers';

// The membership section and its three dialogs (plan 38, Task 7). "Today" is 5 November 2026 in Asia/Jerusalem.
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-05T08:00:00Z'));
  vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.from('2026-11-05T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Role = 'manager' | 'receptionist' | 'fitness_manager';
const conflict = { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };

function mount(role: Role, over: Partial<Member> & { client_number?: string } = {}, handlers: Record<string, Handler> = {}, me: typeof en | typeof he = en) {
  let live: Record<string, unknown> = {};
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', ...over, ...live } as Partial<Member>),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    ...handlers,
  });
  const host = render(
    <Providers me={me}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId="S9" selectedId="M1" />
    </Providers>,
  );
  return {
    host,
    call,
    setLive: (v: Record<string, unknown>) => {
      live = v;
    },
  };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const section = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="section-membership"]');
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const field = (scope: ParentNode, label: string) =>
  must([...scope.querySelectorAll('label')].find((x) => labelText(x) === label)?.control as HTMLInputElement | null | undefined, `field ${label}`);
async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function open(host: ParentNode, button: string, title: string) {
  await flush();
  await press(must(section(host), 'section'), button);
  await flush();
  return dlg(host, title);
}
const gated = () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release: () => act(async () => release()) };
};

describe('the membership section', () => {
  it('a receptionist sees the client number and no membership button', async () => {
    const { host } = mount('receptionist', { client_number: '12345' });
    await flush();
    expect(section(host)!.textContent).toContain('Client number 12345');
    expect(section(host)!.querySelectorAll('button')).toHaveLength(0);
  });

  it('a manager sees deactivate on an active member, activate on an inactive one, expiry and correct client number', async () => {
    const a = mount('manager', { client_number: '12345' });
    await flush();
    const texts = [...section(a.host)!.querySelectorAll('button')].map((b) => b.textContent);
    expect(texts).toEqual(['Deactivate membership', 'Membership expiry', 'Correct client number']);
    cleanup();
    const b = mount('manager', { active: false });
    await flush();
    expect(section(b.host)!.textContent).toContain('Activate membership');
    expect(section(b.host)!.textContent).not.toContain('Client number');
  });

  it('a fitness manager sees none of the three', async () => {
    const { host } = mount('fitness_manager', { client_number: '12345' });
    await flush();
    expect(section(host)!.textContent).toContain('Client number 12345');
    expect(section(host)!.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('activity', () => {
  it('sends the opposite of the current state with the version and the trimmed reason; a blank reason sends nothing', async () => {
    const { host, call } = mount('manager', { version: 7 }, { setMemberActivity: () => member({ id: 'M1', active: false }) });
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    await press(d, 'Confirm');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'setMemberActivity')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), '  left the gym  ');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMemberActivity')[0]!.slice(0, 5)).toEqual([
      'setMemberActivity',
      'b1',
      'M1',
      { active: false, expected_version: 7, reason: 'left the gym' },
      'manager',
    ]);
    expect(dialogOf(host, 'Membership deactivated')).not.toBeNull();
  });

  it('an inactive member is activated', async () => {
    const { host, call } = mount('manager', { active: false }, { setMemberActivity: () => member({ id: 'M1' }) });
    const d = await open(host, 'Activate membership', 'Activate the membership of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'rejoined');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMemberActivity')[0]![3]).toMatchObject({ active: true });
    expect(dialogOf(host, 'Membership activated')).not.toBeNull();
  });

  it('a VERSION_CONFLICT keeps the reason, reads again, and the next press sends the new version under a new key', async () => {
    let n = 0;
    const { host, call, setLive } = mount('manager', { version: 7 }, {
      setMemberActivity: () => (++n === 1 ? conflict : member({ id: 'M1', active: false })),
    });
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'keep me');
    setLive({ version: 8 });
    await press(d, 'Confirm');
    await flush();
    expect(d.isConnected).toBe(true);
    expect(d.querySelector('textarea')!.value).toBe('keep me');
    await press(d, 'Confirm');
    await flush();
    const sent = calls(call, 'setMemberActivity');
    expect(sent[1]![3]).toEqual({ active: false, expected_version: 8, reason: 'keep me' });
    expect(sent[1]![5]).not.toEqual(sent[0]![5]);
  });

  it('a VERSION_CONFLICT where another manager already switched the member keeps the direction it was opened with', async () => {
    let n = 0;
    const { host, call, setLive } = mount('manager', { version: 7 }, {
      setMemberActivity: () => (++n === 1 ? conflict : member({ id: 'M1', active: false })),
    });
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'left the gym');
    setLive({ version: 8, active: false });
    await press(d, 'Confirm');
    await flush();
    expect(d.textContent).toContain('Deactivate the membership of Dana Levi');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMemberActivity')[1]![3]).toEqual({ active: false, expected_version: 8, reason: 'left the gym' });
    expect(dialogOf(host, 'Membership deactivated')).not.toBeNull();
    expect(dialogOf(host, 'Membership activated')).toBeNull();
  });

  it('a VERSION_CONFLICT also reads the list again', async () => {
    const { host, call, setLive } = mount('manager', { version: 7 }, { setMemberActivity: () => conflict });
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'x');
    const before = calls(call, 'members').length;
    setLive({ version: 8 });
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'members').length).toBeGreaterThan(before);
    expect(d.querySelector('textarea')!.value).toBe('x');
  });

  it('two presses send one call, also while the follow-up read runs', async () => {
    const g = gated();
    const { host, call } = mount('manager', {}, {
      setMemberActivity: async () => {
        await g.gate;
        return member({ id: 'M1', active: false });
      },
    });
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'once');
    const confirm = must(buttonByText(d, 'Confirm'), 'confirm');
    await click(confirm);
    await click(confirm);
    await g.release();
    await flush();
    await click(confirm);
    expect(calls(call, 'setMemberActivity')).toHaveLength(1);
  });
});

describe('membership expiry', () => {
  it('opens on today plus one month when there is none and sends the date', async () => {
    const { host, call } = mount('manager', { version: 4 }, { setMembershipExpiry: () => member({ id: 'M1' }) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    expect(field(d, 'Valid until').value).toBe('2026-12-05');
    await press(d, 'Confirm');
    expect(d.textContent).toContain('Please write a reason');
    await typeArea(d.querySelector('textarea'), 'renewed');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMembershipExpiry')[0]!.slice(0, 5)).toEqual([
      'setMembershipExpiry',
      'b1',
      'M1',
      { expires_on: '2026-12-05', expected_version: 4, reason: 'renewed' },
      'manager',
    ]);
    expect(dialogOf(host, 'Membership expiry updated')).not.toBeNull();
  });

  it('opens on the current expiry, and today is allowed but yesterday is not', async () => {
    const { host, call } = mount('manager', { membership_expires_on: '2027-01-10' }, { setMembershipExpiry: () => member({ id: 'M1' }) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    expect(field(d, 'Valid until').value).toBe('2027-01-10');
    await typeArea(d.querySelector('textarea'), 'x');
    await typeInto(field(d, 'Valid until'), '2026-11-04');
    await press(d, 'Confirm');
    expect(calls(call, 'setMembershipExpiry')).toHaveLength(0);
    expect(d.textContent).toContain('Choose today or a later date.');
    await typeInto(field(d, 'Valid until'), '2026-11-05');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMembershipExpiry')[0]![3]).toMatchObject({ expires_on: '2026-11-05' });
  });

  it('a press after midnight in Israel checks the date against the new day', async () => {
    const { host, call } = mount('manager', { membership_expires_on: '2026-11-05' }, { setMembershipExpiry: () => member({ id: 'M1' }) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    expect(field(d, 'Valid until').value).toBe('2026-11-05');
    await typeArea(d.querySelector('textarea'), 'x');
    // 22:30 UTC is 00:30 on 6 November in Israel; the dialog has not drawn again since.
    vi.mocked(Temporal.Now.instant).mockImplementation(() => Temporal.Instant.from('2026-11-05T22:30:00Z'));
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMembershipExpiry')).toHaveLength(0);
    expect(d.textContent).toContain('Choose today or a later date.');
  });

  it('a current expiry that has passed opens on today plus one month', async () => {
    const { host } = mount('manager', { membership_expires_on: '2026-10-01' }, { setMembershipExpiry: () => member({ id: 'M1' }) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    expect(field(d, 'Valid until').value).toBe('2026-12-05');
  });

  it('no expiry sends expires_on null', async () => {
    const { host, call } = mount('manager', { membership_expires_on: '2027-01-10', version: 4 }, { setMembershipExpiry: () => member({ id: 'M1' }) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    await click(field(d, 'No expiry'));
    await typeArea(d.querySelector('textarea'), 'open ended');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'setMembershipExpiry')[0]![3]).toEqual({ expires_on: null, expected_version: 4, reason: 'open ended' });
  });

  it('a VERSION_CONFLICT keeps the input, reads again and resends under a new key', async () => {
    let n = 0;
    const { host, call, setLive } = mount('manager', { version: 4 }, { setMembershipExpiry: () => (++n === 1 ? conflict : member({ id: 'M1' })) });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'keep me');
    setLive({ version: 5 });
    await press(d, 'Confirm');
    await flush();
    expect(d.isConnected).toBe(true);
    expect(field(d, 'Valid until').value).toBe('2026-12-05');
    await press(d, 'Confirm');
    await flush();
    const sent = calls(call, 'setMembershipExpiry');
    expect(sent[1]![3]).toEqual({ expires_on: '2026-12-05', expected_version: 5, reason: 'keep me' });
    expect(sent[1]![5]).not.toEqual(sent[0]![5]);
  });

  it('two presses send one call', async () => {
    const g = gated();
    const { host, call } = mount('manager', {}, {
      setMembershipExpiry: async () => {
        await g.gate;
        return member({ id: 'M1' });
      },
    });
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    await typeArea(d.querySelector('textarea'), 'once');
    const confirm = must(buttonByText(d, 'Confirm'), 'confirm');
    await click(confirm);
    await click(confirm);
    await g.release();
    await flush();
    await click(confirm);
    expect(calls(call, 'setMembershipExpiry')).toHaveLength(1);
  });
});

describe('client number', () => {
  const OPEN = ['Correct client number', 'Correct the client number of Dana Levi'] as const;

  it('sends client_number, the trimmed reason and expected_member_version', async () => {
    const { host, call } = mount('manager', { client_number: '12345', version: 6 }, { updateClientNumber: () => member({ id: 'M1' }) });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '54a321');
    expect(field(d, 'New client number').value).toBe('54321');
    await typeArea(d.querySelector('textarea'), ' typo ');
    await press(d, 'Confirm');
    await flush();
    expect(calls(call, 'updateClientNumber')[0]!.slice(0, 5)).toEqual([
      'updateClientNumber',
      'b1',
      'M1',
      { client_number: '54321', reason: 'typo', expected_member_version: 6 },
      'manager',
    ]);
    expect(dialogOf(host, 'Client number updated')).not.toBeNull();
  });

  it('a pasted number with a dash keeps its five digits', async () => {
    const { host } = mount('manager', { client_number: '12345' }, { updateClientNumber: () => member({ id: 'M1' }) });
    const d = await open(host, ...OPEN);
    await typeCapped(field(d, 'New client number'), '54-321');
    expect(field(d, 'New client number').value).toBe('54321');
  });

  it('the current number shows the same-number text and sends nothing', async () => {
    const { host, call } = mount('manager', { client_number: '12345' }, { updateClientNumber: () => member({ id: 'M1' }) });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '12345');
    await typeArea(d.querySelector('textarea'), 'x');
    await press(d, 'Confirm');
    expect(d.textContent).toContain('This is the current number.');
    expect(calls(call, 'updateClientNumber')).toHaveLength(0);
  });

  it('three digits marks the field and sends nothing', async () => {
    const { host, call } = mount('manager', { client_number: '12345' });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '123');
    await typeArea(d.querySelector('textarea'), 'x');
    await press(d, 'Confirm');
    expect(d.textContent).toContain('4 or 5 digits');
    expect(calls(call, 'updateClientNumber')).toHaveLength(0);
  });

  it('CLIENT_NUMBER_TAKEN keeps the input and shows the error', async () => {
    const { host } = mount('manager', { client_number: '12345' }, {
      updateClientNumber: () => ({ ok: false, problem: { status: 409, code: 'CLIENT_NUMBER_TAKEN', fieldErrors: [] } }),
    });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '54321');
    await typeArea(d.querySelector('textarea'), 'keep me');
    await press(d, 'Confirm');
    await flush();
    expect(d.isConnected).toBe(true);
    expect(field(d, 'New client number').value).toBe('54321');
    expect(d.querySelector('textarea')!.value).toBe('keep me');
    expect(d.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('a VERSION_CONFLICT keeps the input, reads again and resends under a new key', async () => {
    let n = 0;
    const { host, call, setLive } = mount('manager', { client_number: '12345', version: 6 }, { updateClientNumber: () => (++n === 1 ? conflict : member({ id: 'M1' })) });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '54321');
    await typeArea(d.querySelector('textarea'), 'keep me');
    setLive({ version: 7 });
    await press(d, 'Confirm');
    await flush();
    expect(d.isConnected).toBe(true);
    await press(d, 'Confirm');
    await flush();
    const sent = calls(call, 'updateClientNumber');
    expect(sent[1]![3]).toEqual({ client_number: '54321', reason: 'keep me', expected_member_version: 7 });
    expect(sent[1]![5]).not.toEqual(sent[0]![5]);
  });

  it('two presses send one call', async () => {
    const g = gated();
    const { host, call } = mount('manager', { client_number: '12345' }, {
      updateClientNumber: async () => {
        await g.gate;
        return member({ id: 'M1' });
      },
    });
    const d = await open(host, ...OPEN);
    await typeInto(field(d, 'New client number'), '54321');
    await typeArea(d.querySelector('textarea'), 'once');
    const confirm = must(buttonByText(d, 'Confirm'), 'confirm');
    await click(confirm);
    await click(confirm);
    await g.release();
    await flush();
    await click(confirm);
    expect(calls(call, 'updateClientNumber')).toHaveLength(1);
  });
});

// After a VERSION_CONFLICT the dialog waits for the member read it asked for: a press during that read, or after it failed,
// sends no write but reads the member again (the old version would only meet another VERSION_CONFLICT); the press after a successful read sends the new one.
describe.each([
  {
    name: 'activity',
    method: 'setMemberActivity',
    open: ['Deactivate membership', 'Deactivate the membership of Dana Levi'] as [string, string],
    version: (b: Record<string, unknown>) => b.expected_version,
    fill: async (d: HTMLElement) => typeArea(d.querySelector('textarea'), 'keep me'),
  },
  {
    name: 'membership expiry',
    method: 'setMembershipExpiry',
    open: ['Membership expiry', 'Membership expiry of Dana Levi'] as [string, string],
    version: (b: Record<string, unknown>) => b.expected_version,
    fill: async (d: HTMLElement) => typeArea(d.querySelector('textarea'), 'keep me'),
  },
  {
    name: 'client number',
    method: 'updateClientNumber',
    open: ['Correct client number', 'Correct the client number of Dana Levi'] as [string, string],
    version: (b: Record<string, unknown>) => b.expected_member_version,
    fill: async (d: HTMLElement) => {
      await typeInto(field(d, 'New client number'), '54321');
      await typeArea(d.querySelector('textarea'), 'keep me');
    },
  },
])('the $name dialog after a VERSION_CONFLICT', ({ method, open: opening, version, fill }) => {
  /** The first read of the member is version 7; the read after the conflict is `phase`: held, failed, or version 8. */
  function conflicted() {
    const g = gated();
    let phase: 'held' | 'failed' | 'ok' = 'ok';
    let reads = 0;
    const m = mount('manager', { client_number: '12345', version: 7 }, {
      [method]: () => conflict,
      member: async () => {
        if (++reads === 1) return member({ id: 'M1', client_number: '12345', version: 7 });
        if (phase === 'held') await g.gate;
        if (phase === 'failed') return { ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } };
        return member({ id: 'M1', client_number: '12345', version: 8 });
      },
    });
    return { ...m, g, setPhase: (p: typeof phase) => (phase = p) };
  }
  const sentVersions = (call: ReturnType<typeof vi.fn>) => calls(call, method).map((c) => version(c[3] as Record<string, unknown>));

  const reads = (call: ReturnType<typeof vi.fn>) => calls(call, 'member').length;

  it('a press while the member is read again sends no write; the press after the read sends the new version', async () => {
    const { host, call, g, setPhase } = conflicted();
    const d = await open(host, ...opening);
    await fill(d);
    setPhase('held');
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7]);
    expect(must(buttonByText(d, 'Confirm'), 'confirm').disabled).toBe(false);
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7]);
    await g.release();
    await flush();
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7, 8]);
  });

  it('a press after the read failed sends no write and reads again; once a read succeeds the press sends the new version', async () => {
    const { host, call, setPhase } = conflicted();
    const d = await open(host, ...opening);
    await fill(d);
    setPhase('failed');
    await press(d, 'Confirm');
    await flush();
    const afterFailure = reads(call);
    expect(must(buttonByText(d, 'Confirm'), 'confirm').disabled).toBe(false);
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7]);
    expect(reads(call)).toBe(afterFailure + 1);
    setPhase('ok');
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7]);
    await press(d, 'Confirm');
    await flush();
    expect(sentVersions(call)).toEqual([7, 8]);
  });
});

describe('the status badge', () => {
  const badge = (host: ParentNode, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  it('an active member shows Active and no inactive badge', async () => {
    const { host } = mount('manager', { active: true });
    await flush();
    expect(badge(host, 'member-active')?.textContent).toBe('Active');
    expect(badge(host, 'member-inactive')).toBeNull();
  });

  it('an inactive member shows Inactive and no active badge', async () => {
    const { host } = mount('manager', { active: false });
    await flush();
    expect(badge(host, 'member-inactive')?.textContent).toBe('Inactive');
    expect(badge(host, 'member-active')).toBeNull();
  });

  it('a feminine member reads the feminine Hebrew form', async () => {
    const { host } = mount('manager', { active: false, form_of_address: 'feminine' }, {}, he);
    await flush();
    expect(badge(host, 'member-inactive')?.textContent).toBe('לא פעילה');
  });
});

describe('required marks (D503)', () => {
  it('the activity dialog stars the reason', async () => {
    const { host } = mount('manager');
    const d = await open(host, 'Deactivate membership', 'Deactivate the membership of Dana Levi');
    expectStarred(d.querySelector('textarea'));
  });

  it('the expiry dialog stars the reason, not the date', async () => {
    const { host } = mount('manager');
    const d = await open(host, 'Membership expiry', 'Membership expiry of Dana Levi');
    expectStarred(d.querySelector('textarea'));
    expectNotStarred(field(d, 'Valid until'));
  });

  it('the client number dialog stars the new number and the reason', async () => {
    const { host } = mount('manager', { client_number: '12345' });
    const d = await open(host, 'Correct client number', 'Correct the client number of Dana Levi');
    expectStarred(field(d, 'New client number'));
    expectStarred(d.querySelector('textarea'));
  });
});
