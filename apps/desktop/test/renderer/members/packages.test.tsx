import { act } from 'react';
import { Temporal } from 'temporal-polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, Package } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';

// Add a package and extend an expiry: the phone's AddPackageSheet and ExtendExpirySheet as plan-24 style dialogs.
// "Today" is 20 October 2026 in Asia/Jerusalem.
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
  // The polyfill's clock does not follow the faked Date.
  vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.from('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pkg = (over: Partial<Package> = {}): Package =>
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
    version: 1,
    ...over,
  }) as Package;

function mount(role: 'manager' | 'receptionist' | 'consultant', over: Partial<Member> = {}, handlers: Record<string, Handler> = {}) {
  let version = 3;
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', version, ...over }),
    listPackages: () => [pkg()],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    createPackage: () => ({ package: pkg(), member: member({ id: 'M1', version: 4 }) }),
    extendPackageExpiry: () => pkg({ expires_on: '2027-04-01', version: 2 }),
    ...handlers,
  });
  const bump = () => {
    version = 4;
  };
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} ownStaffId="S9" selectedId="M1" />
    </Providers>,
  );
  return { host, call, bump };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const field = (scope: ParentNode, label: string) => {
  const l = [...scope.querySelectorAll('label')].find((x) => x.textContent === label);
  return must(l?.control as HTMLInputElement | null | undefined, `field ${label}`);
};
const block = (host: ParentNode, kind: string) => must(host.querySelector<HTMLElement>(`[data-testid="package-block-${kind}"]`), `block ${kind}`);

async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openAdd(host: ParentNode, kind: 'personal' | 'counselling' = 'personal') {
  await flush();
  await press(block(host, kind), 'Add a package');
  await flush();
  return dlg(host, 'Add a package');
}

describe('add a package', () => {
  it('a receptionist cannot choose a personal package', async () => {
    const { host, call } = mount('receptionist');
    await flush();
    // The personal block (if shown) has no add button; counselling does, with no package kind to choose.
    expect(host.querySelector('[data-testid="package-block-personal"]')?.textContent ?? '').not.toContain('Add a package');
    const d = await openAdd(host, 'counselling');
    expect(d.querySelector('[data-kind]')).toBeNull();
    await typeInto(field(d, 'Number of sessions'), '4');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')[0]![3]).toMatchObject({ kind: 'counselling', count: 4 });
  });

  it('sends the count, the default expiry in the Jerusalem date, the price in agorot and the member version', async () => {
    const { host, call } = mount('manager');
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '10');
    expect(field(d, 'Valid until').value).toBe('2027-10-20');
    await typeInto(field(d, 'Price per unit, in ₪ (optional)'), '45.5');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')).toHaveLength(1);
    expect(calls(call, 'createPackage')[0]!.slice(0, 4)).toEqual([
      'createPackage',
      'b1',
      'M1',
      { kind: 'personal', count: 10, expires_on: '2027-10-20', price_per_workout_minor: 4550, expected_member_version: 3 },
    ]);
  });

  it('no expiry leaves the expiry out', async () => {
    const { host, call } = mount('manager');
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '5');
    await click(field(d, 'No expiry'));
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')[0]![3]).toEqual({ kind: 'personal', count: 5, expected_member_version: 3 });
  });

  it('expiry before today is refused locally', async () => {
    const { host, call } = mount('manager');
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '5');
    await typeInto(field(d, 'Valid until'), '2026-10-19');
    await press(d, 'Add the package');
    await flush();
    expect(d.querySelector('.field-error')?.textContent).toBe('The expiry cannot be before today');
    expect(calls(call, 'createPackage')).toHaveLength(0);
    // Today itself is allowed.
    await typeInto(field(d, 'Valid until'), '2026-10-20');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')).toHaveLength(1);
  });

  it('a missing count and a bad price show a line and send nothing', async () => {
    const { host, call } = mount('manager');
    const d = await openAdd(host);
    await press(d, 'Add the package');
    expect(d.textContent).toContain('Enter a whole number from 1 to 200');
    await typeInto(field(d, 'Number of workouts'), '201');
    await press(d, 'Add the package');
    expect(d.textContent).toContain('Enter a whole number from 1 to 200');
    await typeInto(field(d, 'Number of workouts'), '5');
    await typeInto(field(d, 'Price per unit, in ₪ (optional)'), '100001');
    await press(d, 'Add the package');
    expect(d.textContent).toContain('Enter a price from 0 to 100,000 ₪');
    expect(calls(call, 'createPackage')).toHaveLength(0);
  });

  it('a couples package is offered with a partner (consultant, manager) and says both partners get it', async () => {
    const { host, call } = mount('manager', { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } });
    const d = await openAdd(host);
    await press(d, 'Couples workouts');
    expect(d.textContent).toContain('The package is added for both partners, including Eli.');
    await typeInto(field(d, 'Number of workouts'), '8');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')[0]![3]).toMatchObject({ kind: 'couples', count: 8 });
  });

  it('no couples choice without a partner', async () => {
    const { host } = mount('manager');
    const d = await openAdd(host);
    expect(buttonByText(d, 'Couples workouts')).toBeNull();
  });

  it('a member with no trainer needs the first trainer', async () => {
    const { host, call } = mount('manager', { assigned_trainer: null });
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '5');
    await press(d, 'Add the package');
    expect(d.textContent).toContain('Please choose a trainer');
    expect(calls(call, 'createPackage')).toHaveLength(0);
    await press(d, 'Eli Trainer');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')[0]![3]).toMatchObject({ first_trainer_staff_id: 'S2' });
  });

  it('a VERSION_CONFLICT keeps the input and reloads the member', async () => {
    let n = 0;
    const { host, call, bump } = mount('manager', {}, {
      createPackage: () => {
        n += 1;
        if (n === 1) {
          bump();
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { package: pkg(), member: member({ id: 'M1', version: 5 }) };
      },
    });
    const d = await openAdd(host);
    const before = calls(call, 'member').length;
    await typeInto(field(d, 'Number of workouts'), '7');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(d.isConnected).toBe(true);
    expect(field(d, 'Number of workouts').value).toBe('7');
    await press(d, 'Add the package');
    await flush();
    expect(calls(call, 'createPackage')[1]![3]).toMatchObject({ count: 7, expected_member_version: 4 });
  });

  it('two presses send one createPackage', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { host, call } = mount('manager', {}, {
      createPackage: async () => {
        await gate;
        return { package: pkg(), member: member({ id: 'M1', version: 4 }) };
      },
    });
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '5');
    const confirm = must(buttonByText(d, 'Add the package'), 'confirm');
    await click(confirm);
    await click(confirm);
    await act(async () => release());
    await flush();
    expect(calls(call, 'createPackage')).toHaveLength(1);
  });

  it('the D238 summary window shows after success', async () => {
    const { host } = mount('manager');
    const d = await openAdd(host);
    await typeInto(field(d, 'Number of workouts'), '5');
    await press(d, 'Add the package');
    await flush();
    expect(dialogOf(host, 'Add a package')).toBeNull();
    const f = dlg(host, 'Package added');
    expect([...f.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
  });
});

describe('extend the expiry', () => {
  async function openExtend(host: ParentNode) {
    await flush();
    await press(block(host, 'personal'), 'Extend expiry');
    await flush();
    return dlg(host, 'Extend expiry');
  }

  it('only a manager sees the button', async () => {
    const { host } = mount('consultant');
    await flush();
    expect(block(host, 'personal').textContent).not.toContain('Extend expiry');
  });

  it('a reason is required, then it sends the new date, the package version and the reason', async () => {
    const { host, call } = mount('manager');
    const d = await openExtend(host);
    expect(field(d, 'New expiry').value).toBe('2027-04-01');
    await press(d, 'Confirm the extension');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'extendPackageExpiry')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), 'agreed at the desk');
    await press(d, 'Confirm the extension');
    await flush();
    expect(calls(call, 'extendPackageExpiry')[0]!.slice(0, 5)).toEqual([
      'extendPackageExpiry',
      'b1',
      'M1',
      'p1',
      { expires_on: '2027-04-01', expected_version: 1, reason: 'agreed at the desk' },
    ]);
    expect(dialogOf(host, 'Expiry updated')).not.toBeNull();
  });

  it('a date not after the current expiry is refused locally', async () => {
    const { host, call } = mount('manager');
    const d = await openExtend(host);
    await typeInto(field(d, 'New expiry'), '2027-03-01');
    await typeArea(d.querySelector('textarea'), 'x');
    await press(d, 'Confirm the extension');
    expect(d.textContent).toContain('Choose a date after the current expiry');
    expect(calls(call, 'extendPackageExpiry')).toHaveLength(0);
  });

  it('no expiry sends null', async () => {
    const { host, call } = mount('manager');
    const d = await openExtend(host);
    await click(field(d, 'No expiry'));
    await typeArea(d.querySelector('textarea'), 'open ended');
    await press(d, 'Confirm the extension');
    await flush();
    expect(calls(call, 'extendPackageExpiry')[0]![4]).toMatchObject({ expires_on: null });
  });

  it('a VERSION_CONFLICT keeps the reason and reloads the member and the packages', async () => {
    const { host, call } = mount('manager', {}, {
      extendPackageExpiry: () => ({ ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }),
    });
    const d = await openExtend(host);
    const before = calls(call, 'listPackages').length;
    await typeArea(d.querySelector('textarea'), 'keep me');
    await press(d, 'Confirm the extension');
    await flush();
    expect(calls(call, 'listPackages').length).toBeGreaterThan(before);
    expect(d.isConnected).toBe(true);
    expect(d.querySelector('textarea')!.value).toBe('keep me');
  });

  it('after a VERSION_CONFLICT the next Confirm sends the reloaded package version', async () => {
    let version = 1;
    let n = 0;
    const { host, call } = mount('manager', {}, {
      listPackages: () => [pkg({ version })],
      extendPackageExpiry: () => {
        n += 1;
        if (n === 1) {
          version = 2;
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return pkg({ expires_on: '2027-05-01', version: 3 });
      },
    });
    const d = await openExtend(host);
    await typeInto(field(d, 'New expiry'), '2027-05-01');
    await typeArea(d.querySelector('textarea'), 'keep me');
    await press(d, 'Confirm the extension');
    await flush();
    expect(d.isConnected).toBe(true);
    await press(d, 'Confirm the extension');
    await flush();
    expect(calls(call, 'extendPackageExpiry')[1]![4]).toEqual({ expires_on: '2027-05-01', expected_version: 2, reason: 'keep me' });
  });

  it('the dialog closes when the package is gone after a reload', async () => {
    let gone = false;
    const { host } = mount('manager', {}, {
      listPackages: () => (gone ? [] : [pkg()]),
      extendPackageExpiry: () => {
        gone = true;
        return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
      },
    });
    const d = await openExtend(host);
    await typeArea(d.querySelector('textarea'), 'x');
    await press(d, 'Confirm the extension');
    await flush();
    expect(d.isConnected).toBe(false);
  });

  it('two presses send one extendPackageExpiry', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { host, call } = mount('manager', {}, {
      extendPackageExpiry: async () => {
        await gate;
        return pkg({ version: 2 });
      },
    });
    const d = await openExtend(host);
    await typeArea(d.querySelector('textarea'), 'once');
    const confirm = must(buttonByText(d, 'Confirm the extension'), 'confirm');
    await click(confirm);
    await click(confirm);
    await act(async () => release());
    await flush();
    expect(calls(call, 'extendPackageExpiry')).toHaveLength(1);
  });
});
