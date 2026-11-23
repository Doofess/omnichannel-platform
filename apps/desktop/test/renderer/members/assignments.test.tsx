import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByLabel, buttonByText, cleanup, click, expectStarred, render, stubMatchMedia } from '../helpers';

// Trainer and consultant reassignment: the phone's ReassignSheet and ConsultantSheet as dialogs (D124, D136, plan 21).
beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Role = 'manager' | 'receptionist' | 'consultant' | 'trainer';

function mount(role: Role, over: Partial<Member> = {}, handlers: Record<string, Handler> = {}) {
  let version = 3;
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', version, ...over }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    reassignTrainer: () => ({ assignment: {}, member: member({ id: 'M1', version: 4 }) }),
    reassignConsultant: () => member({ id: 'M1', version: 4, assigned_consultant: { staff_id: 'C9', display_name: 'Eli C' } }),
    ...handlers,
  });
  const bump = () => {
    version = 4;
  };
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId="S1" selectedId="M1" />
    </Providers>,
  );
  return { host, call, bump };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const section = (host: ParentNode, name: string) => must(host.querySelector<HTMLElement>(`[data-testid="section-${name}"]`), `section ${name}`);

async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openReassign(host: ParentNode) {
  await flush();
  await click(must(buttonByLabel(section(host, 'trainer'), 'Change trainer'), 'Change trainer'));
  await flush();
  return dlg(host, 'Change trainer');
}

describe('trainer reassignment', () => {
  it('reassign asks for confirmation and names both trainers', async () => {
    const { host, call } = mount('manager');
    const d = await openReassign(host);
    // The current trainer is not offered.
    expect(buttonByText(d, 'Dana Trainer')).toBeNull();
    expect(d.textContent).toContain('Sessions already booked with the previous trainer stay.');
    expect(d.textContent).toContain('Standing weekly times with the previous trainer stop.');
    await press(d, 'Eli Trainer');
    expect(d.textContent).toContain('The trainer changes from Dana Trainer to Eli Trainer. Both trainers are notified.');
    await typeArea(d.querySelector('textarea'), 'moved shifts');
    expect(calls(call, 'reassignTrainer')).toHaveLength(0);
    await press(d, 'Confirm the change');
    await flush();
    expect(calls(call, 'reassignTrainer')[0]!.slice(0, 5)).toEqual([
      'reassignTrainer',
      'b1',
      'M1',
      { trainer_staff_id: 'S2', expected_member_version: 3, reason: 'moved shifts' },
      'manager',
    ]);
  });

  it('a first assignment shows the first-assignment summary and no both-trainers text', async () => {
    const { host } = mount('manager', { assigned_trainer: null });
    const d = await openReassign(host);
    await press(d, 'Dana Trainer');
    expect(d.textContent).toContain('Dana Trainer becomes the trainer and is notified.');
    expect(d.textContent).not.toContain('Both trainers');
    expect(d.textContent).not.toContain('No trainer assigned');
  });

  it('needs a trainer and a reason before it sends', async () => {
    const { host, call } = mount('consultant');
    const d = await openReassign(host);
    await press(d, 'Confirm the change');
    expect(d.textContent).toContain('Please choose a trainer');
    expect(d.textContent).toContain('Please write a reason');
    await press(d, 'Eli Trainer');
    await press(d, 'Confirm the change');
    expect(calls(call, 'reassignTrainer')).toHaveLength(0);
  });

  it('a partner moves too: the couple note shows for a coupled member', async () => {
    const { host } = mount('manager', { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } });
    const d = await openReassign(host);
    expect(d.textContent).toContain('The partner moves to this trainer too.');
  });

  it('a trainer sees no reassign', async () => {
    const { host } = mount('trainer');
    await flush();
    expect(buttonByLabel(section(host, 'trainer'), 'Change trainer')).toBeNull();
  });

  it('a VERSION_CONFLICT keeps the dialog and its input, reloads, and the next press sends the new version', async () => {
    let n = 0;
    const { host, call, bump } = mount('manager', {}, {
      reassignTrainer: () => {
        n += 1;
        if (n === 1) {
          bump();
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { assignment: {}, member: member({ id: 'M1', version: 5 }) };
      },
    });
    const d = await openReassign(host);
    await press(d, 'Eli Trainer');
    await typeArea(d.querySelector('textarea'), 'moved shifts');
    const before = calls(call, 'member').length;
    await press(d, 'Confirm the change');
    await flush();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(d.isConnected).toBe(true);
    expect(d.querySelector('textarea')?.value).toBe('moved shifts');
    await press(d, 'Confirm the change');
    await flush();
    expect(calls(call, 'reassignTrainer')[1]![3]).toMatchObject({ trainer_staff_id: 'S2', expected_member_version: 4 });
  });

  it('each success shows the summary window and reloads', async () => {
    const { host, call } = mount('manager');
    const d = await openReassign(host);
    await press(d, 'Eli Trainer');
    await typeArea(d.querySelector('textarea'), 'moved shifts');
    const before = calls(call, 'member').length;
    await press(d, 'Confirm the change');
    await flush();
    expect(dialogOf(host, 'Change trainer')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    dlg(host, 'Trainer changed to Eli Trainer');
  });
});

describe('consultant change', () => {
  async function openConsultant(host: ParentNode) {
    await flush();
    await click(must(buttonByLabel(section(host, 'trainer'), 'Change assigned consultant'), 'Change assigned consultant'));
    await flush();
    return dlg(host, 'Change assigned consultant');
  }

  it('a receptionist changes the consultant with a reason, then the summary window shows and the page reloads', async () => {
    const { host, call } = mount('receptionist');
    const d = await openConsultant(host);
    // The current consultant is not offered.
    expect(buttonByText(d, 'Noa Consultant')).toBeNull();
    await press(d, 'Eli C');
    await typeArea(d.querySelector('textarea'), 'on leave');
    const before = calls(call, 'member').length;
    await press(d, 'Confirm the change');
    await flush();
    expect(calls(call, 'reassignConsultant')[0]!.slice(0, 5)).toEqual([
      'reassignConsultant',
      'b1',
      'M1',
      { consultant_staff_id: 'C9', expected_member_version: 3, reason: 'on leave' },
      'receptionist',
    ]);
    expect(dialogOf(host, 'Change assigned consultant')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    dlg(host, 'Assigned consultant changed to Eli C');
  });

  it('a trainer sees no consultant change', async () => {
    const { host } = mount('trainer');
    await flush();
    expect(buttonByLabel(section(host, 'trainer'), 'Change assigned consultant')).toBeNull();
  });

  it('a VERSION_CONFLICT reloads the page member and keeps the dialog', async () => {
    const { host, call } = mount('manager', {}, {
      reassignConsultant: () => ({ ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }),
    });
    const d = await openConsultant(host);
    await press(d, 'Eli C');
    await typeArea(d.querySelector('textarea'), 'x');
    const before = calls(call, 'member').length;
    await press(d, 'Confirm the change');
    await flush();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(d.isConnected).toBe(true);
  });
});

describe('required marks (D503)', () => {
  it('the trainer change stars the choose heading and the reason', async () => {
    const { host } = mount('consultant');
    const d = await openReassign(host);
    expect(d.querySelector('.appt-lead .field-required')).not.toBeNull();
    expectStarred(d.querySelector('textarea'));
  });

  it('the consultant change stars the choose heading and the reason', async () => {
    const { host } = mount('receptionist');
    await flush();
    await click(must(buttonByLabel(section(host, 'trainer'), 'Change assigned consultant'), 'Change assigned consultant'));
    await flush();
    const d = dlg(host, 'Change assigned consultant');
    expect(d.querySelector('.appt-lead .field-required')).not.toBeNull();
    expectStarred(d.querySelector('textarea'));
  });
});
