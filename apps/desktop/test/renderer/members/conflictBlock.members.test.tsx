import { powersOf } from '../powers';
import { act } from 'react';
import { Temporal } from 'temporal-polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, Package } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, problem, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByLabel, buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';

// After a VERSION_CONFLICT the extend expiry, free workout, reassign trainer and consultant dialogs wait for the read they
// asked for: a press during that read, or after it failed, sends no write but reads again; the press after a successful
// read sends the version the write carries (the package's for extend expiry, the member's for the others).
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
  vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.from('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pkg = (version: number): Package =>
  ({
    id: 'p1',
    member_id: 'M1',
    count: 10,
    used: 2,
    remaining: 8,
    expires_on: '2027-03-01',
    expired_now: false,
    price_per_workout_minor: null,
    kind: 'personal',
    couple_purchase_id: null,
    purchased_at: '2026-10-01T08:00:00Z',
    version,
  }) as Package;

const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const section = (host: ParentNode, name: string) => must(host.querySelector<HTMLElement>(`[data-testid="section-${name}"]`), `section ${name}`);
const block = (host: ParentNode, kind: string) => must(host.querySelector<HTMLElement>(`[data-testid="package-block-${kind}"]`), `block ${kind}`);
async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const gated = () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release: () => act(async () => release()) };
};

type World = { member: number; pkg: number };
type Phase = 'ok' | 'held' | 'failed';

type Case = {
  name: string;
  method: string;
  /** The write's argument list holds the body at this index. */
  bodyAt: number;
  /** The version the body sends. */
  version: (body: Record<string, unknown>) => unknown;
  /** The version the first read has, and the one every read after the conflict has. */
  first: number;
  next: number;
  /** What the refused write makes the server hold now: only the version the write sends changes. */
  bump: (w: World) => void;
  /** The answer to the write that succeeds. */
  done: () => unknown;
  open: (host: HTMLElement) => Promise<HTMLElement>;
  /** Fills the form and presses the button until the write is sent once. */
  start: (host: HTMLElement, d: HTMLElement) => Promise<void>;
  /** A later press of the button the person has in front of them. */
  again: (host: HTMLElement, d: HTMLElement) => Promise<void>;
  role?: 'manager';
  powers?: string[];
};

const openBy = (where: (host: ParentNode) => ParentNode, button: string, title: string) => async (host: HTMLElement) => {
  await flush();
  const pencil = ['Change trainer', 'Change assigned consultant'].includes(button) ? buttonByLabel(where(host), button) : buttonByText(where(host), button);
  await click(must(pencil, `button ${button}`));
  await flush();
  return dlg(host, title);
};
const reasonThenPress = (pick: string | null, confirm: string) => async (_host: HTMLElement, d: HTMLElement) => {
  if (pick) await press(d, pick);
  await typeArea(d.querySelector('textarea'), 'keep me');
  await press(d, confirm);
};

const cases: Case[] = [
  {
    name: 'extend expiry',
    method: 'extendPackageExpiry',
    bodyAt: 4,
    version: (b) => b.expected_version,
    first: 1,
    next: 2,
    bump: (w) => {
      w.pkg = 2;
    },
    done: () => pkg(3),
    open: openBy((h) => block(h, 'personal'), 'Extend expiry', 'Extend Expiry'),
    start: reasonThenPress(null, 'Confirm the extension'),
    again: async (_h, d) => void (await press(d, 'Confirm the extension')),
  },
  {
    name: 'free workout',
    method: 'giveFreeWorkout',
    bodyAt: 3,
    version: (b) => b.expected_member_version,
    first: 3,
    next: 9,
    bump: (w) => {
      w.member = 9;
    },
    done: () => ({ package: {}, member: member({ id: 'M1', version: 10 }) }),
    open: async (host) => {
      await flush();
      await press(host, 'Free session');
      await flush();
      return dlg(host, 'Free Session');
    },
    start: async (host, d) => {
      await typeArea(d.querySelector('textarea'), 'keep me');
      await press(d, 'Add');
      await press(dlg(host, 'Add a Free Session'), 'Add');
    },
    again: async (host) => void (await press(dlg(host, 'Add a Free Session'), 'Add')),
    powers: ['credits.grant_free_workout'],
  },
  {
    name: 'reassign trainer',
    method: 'reassignTrainer',
    bodyAt: 3,
    version: (b) => b.expected_member_version,
    first: 3,
    next: 9,
    bump: (w) => {
      w.member = 9;
    },
    done: () => ({ assignment: {}, member: member({ id: 'M1', version: 10 }) }),
    open: openBy((h) => section(h, 'trainer'), 'Change trainer', 'Change Trainer'),
    start: reasonThenPress('Eli Trainer', 'Confirm the change'),
    again: async (_h, d) => void (await press(d, 'Confirm the change')),
  },
  {
    name: 'change consultant',
    method: 'reassignConsultant',
    bodyAt: 3,
    version: (b) => b.expected_member_version,
    first: 3,
    next: 9,
    bump: (w) => {
      w.member = 9;
    },
    done: () => member({ id: 'M1', version: 10, assigned_consultant: { staff_id: 'C9', display_name: 'Eli C' } }),
    open: openBy((h) => section(h, 'trainer'), 'Change assigned consultant', 'Change Assigned Consultant'),
    start: reasonThenPress('Eli C', 'Confirm the change'),
    again: async (_h, d) => void (await press(d, 'Confirm the change')),
  },
];

function setup(c: Case) {
  const world: World = { member: 3, pkg: 1 };
  const g = gated();
  let phase: Phase = 'ok';
  let writes = 0;
  const handlers: Record<string, Handler> = {
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: async () => {
      if (phase === 'held') await g.gate;
      if (phase === 'failed') return { ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } };
      return member({ id: 'M1', version: world.member } as Partial<Member>);
    },
    listPackages: () => [pkg(world.pkg)],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    [c.method]: () => {
      if (++writes > 1) return c.done();
      c.bump(world);
      return problem('VERSION_CONFLICT');
    },
  };
  const call = installApi(handlers);
  const host = render(
    <Providers me={en}>
      <MembersPage
        branchId="b1"
        role="manager"
        staff={powersOf('manager')}
        ownStaffId="S9"
        selectedId="M1"
        {...(c.powers ? { powers: requestPowers(c.powers) } : {})}
      />
    </Providers>,
  );
  return { host, call, g, setPhase: (p: Phase) => (phase = p) };
}

describe.each(cases)('the $name dialog after a VERSION_CONFLICT', (c) => {
  const sent = (call: ReturnType<typeof vi.fn>) => calls(call, c.method).map((x) => c.version(x[c.bodyAt] as Record<string, unknown>));
  const reads = (call: ReturnType<typeof vi.fn>) => calls(call, 'member').length;

  it('a press before the re-read lands sends no second write and starts another read', async () => {
    const { host, call, g, setPhase } = setup(c);
    const d = await c.open(host);
    setPhase('held');
    await c.start(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first]);
    const afterConflict = reads(call);
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first]);
    expect(reads(call)).toBeGreaterThan(afterConflict);
    await g.release();
    await flush();
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first, c.next]);
  });

  it('a press after the re-read failed reads again and sends nothing; once a read succeeds the press sends the new version', async () => {
    const { host, call, setPhase } = setup(c);
    const d = await c.open(host);
    setPhase('failed');
    await c.start(host, d);
    await flush();
    const afterFailure = reads(call);
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first]);
    expect(reads(call)).toBeGreaterThan(afterFailure);
    setPhase('ok');
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first]);
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first, c.next]);
  });

  it('a read that changes only the version the write sends unblocks the press with the new version', async () => {
    const { host, call } = setup(c);
    const d = await c.open(host);
    await c.start(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first]);
    await c.again(host, d);
    await flush();
    expect(sent(call)).toEqual([c.first, c.next]);
  });
});
