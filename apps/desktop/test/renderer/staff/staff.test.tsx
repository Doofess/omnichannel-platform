// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRow } from '@omni/api-contract';
import { grantableRoles } from '@omni/client-core/staff';
import { Providers } from '../../../src/renderer/app/Providers';
import { StaffPage } from '../../../src/renderer/staff/StaffPage';
import { en, must } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, expectNotStarred, expectStarred, labelText, click, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (staff_id: string, staff_number: number, display_name: string, roles: string[], over: Partial<StaffRow> = {}): StaffRow => ({
  staff_id,
  staff_number,
  display_name,
  phone_e164: '+972501110000',
  state: 'active',
  roles,
  version: 3,
  ...over,
});
const ROWS = (): StaffRow[] => [
  row('s1', 1, 'Mia Boss', ['manager'], { version: 1 }),
  row('s2', 12, 'Dana Coach', ['trainer', 'receptionist']),
  row('s3', 13, 'Noa Invited', ['consultant'], { state: 'invited', phone_e164: null }),
];

const problem = (code: string, status = 409) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const NETWORK = { ok: false, network: true };

const wrap = (ui: ReactNode, me: Record<string, unknown> = en) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Providers me={me as never}>{ui}</Providers>
  </QueryClientProvider>
);

/** `lists` is what each successive GET staff answers; the last one repeats. */
function mount(role: string, handlers: Record<string, Handler> = {}, lists: StaffRow[][] = [ROWS()], me: Parameters<typeof wrap>[1] = en, mayAccess = true) {
  let n = 0;
  const call = installApi({ staffList: () => ({ staff: lists[Math.min(n++, lists.length - 1)] }), ...handlers });
  const host = render(wrap(<StaffPage branchId="b1" role={role as never} ownStaffId="s1" mayAccess={mayAccess} />, me));
  return { host, call };
}

const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const tag = (scope: ParentNode, id: string) => must(scope.querySelector<HTMLElement>(`[data-testid="${id}"]`), id);
const rowOf = (host: ParentNode, id: string) => must(host.querySelector<HTMLElement>(`[data-staff="${id}"]`), `row ${id}`);
const dialog = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'window');
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const chip = (scope: ParentNode, role: string) => must(scope.querySelector<HTMLButtonElement>(`[data-role="${role}"]`), `chip ${role}`);
const field = (scope: ParentNode, label: string) => {
  const l = [...scope.querySelectorAll('label')].find((x) => labelText(x) === label);
  return must(l ? scope.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(l.htmlFor)}`) : null, `field ${label}`);
};
async function typeText(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  if (el instanceof HTMLInputElement) return typeInto(el, value);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const idemKey = (c: unknown[]) => (c[c.length - 1] as { idempotencyKey: string }).idempotencyKey;
const ready = (host: ParentNode) => vi.waitFor(() => expect(host.querySelectorAll('[data-staff]').length).toBeGreaterThan(0));
const confirmOff = (w: ParentNode) => must(buttonByText(w, 'Confirm'), 'Confirm').disabled;

describe('list', () => {
  it('the_title_carries_the_badge_icon_D437', async () => {
    const { host } = mount('manager');
    await ready(host);
    expect(host.querySelector('h1 > svg[data-icon="user-circle-gear"]')).not.toBeNull();
  });

  it('shows number, name, you, labels in order, invited and the actions the rank allows', async () => {
    const { host } = mount('manager');
    await ready(host);
    const own = rowOf(host, 's1');
    expect(own.textContent).toContain('#1');
    expect(own.textContent).toContain('Mia Boss');
    expect(own.textContent).toContain('(you)');
    expect(own.querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(own.querySelector('.st-actions')).toBeNull();
    expect(own.querySelector('[data-testid="staff-roles"]')).not.toBeNull();
    const dana = rowOf(host, 's2');
    expect(dana.textContent).toContain('#12');
    expect(dana.textContent).toContain('Receptionist · Trainer');
    expect(dana.textContent).not.toContain('(you)');
    expect(dana.textContent).not.toContain('Not signed in yet');
    expect(rowOf(host, 's3').textContent).toContain('Not signed in yet');
    expect(host.querySelectorAll('[data-testid="staff-add"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid="staff-access"]')).toHaveLength(2);
    expect(host.querySelector('[data-testid="staff-remove"]')).toBeNull();
  });

  it('a staff row shows an icon for each of its roles and keeps the invited note after them', async () => {
    const { host } = mount('manager');
    await ready(host);
    const words = rowOf(host, 's2').querySelectorAll('.st-meta [data-role-word]');
    expect(words).toHaveLength(2);
    expect([...words].every((w) => w.querySelector('svg') !== null)).toBe(true);
    expect(rowOf(host, 's3').querySelector('.st-meta')!.lastElementChild!.className).toBe('st-invited');
  });

  it('shows no access switch without the staff.access permission', async () => {
    const { host } = mount('manager', {}, [ROWS()], en, false);
    await ready(host);
    expect(host.querySelectorAll('[data-testid="staff-access"]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-testid="staff-roles"]').length).toBeGreaterThan(0);
  });

  it('an off row is greyed with the Inactive tag and a switch that is off; an on row has neither', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off' }), row('s3', 13, 'Noa On', ['consultant'], { access: 'on' })]];
    const { host } = mount('manager', {}, lists);
    await ready(host);
    const off = rowOf(host, 's2');
    expect(off.classList.contains('st-off')).toBe(true);
    expect(tag(off, 'staff-off-tag').textContent).toBe('Inactive');
    expect(tag(off, 'staff-access').getAttribute('role')).toBe('switch');
    expect(tag(off, 'staff-access').getAttribute('aria-checked')).toBe('false');
    const on = rowOf(host, 's3');
    expect(on.classList.contains('st-off')).toBe(false);
    expect(on.querySelector('[data-testid="staff-off-tag"]')).toBeNull();
    expect(tag(on, 'staff-access').getAttribute('aria-checked')).toBe('true');
  });

  it('a vice manager gets no Change roles or Remove on a row holding manager', async () => {
    const { host } = mount('vice_manager');
    await ready(host);
    const boss = rowOf(host, 's1');
    expect(boss.querySelector('[data-testid="staff-roles"]')).toBeNull();
    expect(boss.querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-roles"]')).not.toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-roles"]')!.getAttribute('aria-label')).toBe('Change roles');
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-roles"]')!.textContent).toBe('');
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-access"]')).not.toBeNull();
  });

  it('a branch manager sees Change roles but no Remove on another row holding manager', async () => {
    const lists = [[...ROWS(), row('s4', 14, 'Ron Peer', ['manager', 'trainer'])]];
    const { host } = mount('manager', {}, lists);
    await ready(host);
    const peer = rowOf(host, 's4');
    expect(peer.querySelector('[data-testid="staff-roles"]')).not.toBeNull();
    expect(peer.querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-access"]')).not.toBeNull();
  });

  it('role labels about another person use the neutral form, not the viewer feminine form', async () => {
    const lists = [[row('s2', 12, 'Dana Coach', ['trainer'])]];
    const { host } = mount('manager', {}, lists, { language: 'he', form_of_address: 'feminine' });
    await ready(host);
    expect(rowOf(host, 's2').textContent).toContain('מאמן/ת');
    expect(rowOf(host, 's2').textContent).not.toContain('מאמנת');
  });
});

async function openAdd(host: HTMLElement) {
  await click(tag(host, 'staff-add'));
  return dialog(host);
}
async function fillAdd(w: HTMLElement, phone = '050-123 4567', started: string | null = '2024-03-05') {
  await typeText(field(w, 'Full name in English'), '  New Person ');
  await typeText(field(w, 'Phone'), phone);
  if (started !== null) await typeText(field(w, 'Start date'), started);
}

describe('add', () => {
  it('offers exactly the roles the acting role may grant', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    const shown = [...w.querySelectorAll('[data-role]')].map((c) => c.getAttribute('data-role'));
    expect(shown).toEqual(grantableRoles('manager'));
    expect(shown).not.toContain('manager');
  });

  it('stars the phone and the role heading, not the names', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    expectStarred(field(w, 'Phone'));
    expect(must(w.querySelector('.st-choice .appt-lead'), 'role heading').querySelector('.field-required')).not.toBeNull();
    expectNotStarred(field(w, 'Full name in English'));
    expectNotStarred(field(w, 'Full name in Hebrew'));
  });

  it('refuses a bad phone and no role, with no request', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w, '12345');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('The phone number is not valid');
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('Choose at least one role.');
    expect(calls(call, 'createStaff')).toHaveLength(0);
  });

  it('sends the normalised phone after a confirmation that lists the roles', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer', 'consultant']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'consultant'));
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('New Person');
    expect(w.textContent).toContain('050-123-4567');
    expect(w.textContent).toContain('Consultant · Trainer');
    expect(calls(call, 'createStaff')).toHaveLength(0);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    expect(calls(call, 'createStaff')[0]!.slice(0, 3)).toEqual([
      'createStaff',
      'b1',
      { name_en: 'New Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['consultant', 'trainer'] },
    ]);
    await vi.waitFor(() => expect(host.textContent).toContain('Staff member added'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('adds a staff member with phone and roles only (D466)', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'No name', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await typeText(field(w, 'Phone'), '050-123 4567');
    await typeText(field(w, 'Start date'), '2024-03-05');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.querySelector('[data-testid="names-missing"]')).toBeNull();
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    expect(calls(call, 'createStaff')[0]![2]).toEqual({ phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'] });
  });

  it('shows the start date between the phone and the roles, starred like the phone', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    expectStarred(field(w, 'Start date'));
    const all = [...w.querySelectorAll('input, [data-role]')];
    const at = (el: Element) => all.indexOf(el);
    expect(at(field(w, 'Phone'))).toBeLessThan(at(field(w, 'Start date')));
    expect(at(field(w, 'Start date'))).toBeLessThan(at(chip(w, 'trainer')));
  });

  it('an empty start date is refused with its message and nothing is sent', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w, '050-123 4567', null);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('Fill in the start date.');
    expect(buttonByText(w, 'Confirm')).toBeNull();
    expect(calls(call, 'createStaff')).toHaveLength(0);
  });

  it.each(['1979-12-31', '2999-01-01'])('a start date of %s is refused as invalid and nothing is sent', async (bad) => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w, '050-123 4567', bad);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('The date must be between 1980 and one year from today.');
    expect(calls(call, 'createStaff')).toHaveLength(0);
  });

  it('the change-roles window has no start date field', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openRoles(host, 's2');
    expect(w.textContent).not.toContain('Start date');
  });

  it('the add form has no names hint (names are optional)', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    expect(w.textContent).not.toContain('Fill in at least one of the two.');
  });

  it('a nameless add confirms with the fallback, not an empty name', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    await typeText(field(w, 'Phone'), '050-123 4567');
    await typeText(field(w, 'Start date'), '2024-03-05');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(w.textContent).toContain('No name yet (');
  });

  it('add sends both names', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await typeText(field(w, 'Full name in Hebrew'), ' אדם חדש ');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    expect(calls(call, 'createStaff')[0]![2]).toEqual({ name_he: 'אדם חדש', name_en: 'New Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'] });
  });

  it('has no form-of-address choice and sends no form_of_address (D464)', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    expect(w.querySelector('[data-form]')).toBeNull();
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    expect(calls(call, 'createStaff')[0]![2]).not.toHaveProperty('form_of_address');
  });

  it('STAFF_PHONE_TAKEN returns to the form with its text', async () => {
    const { host } = mount('manager', { createStaff: () => problem('STAFF_PHONE_TAKEN') });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('This number already belongs to another staff member.'));
    expect(field(w, 'Full name in English').value).toBe('  New Person ');
    expect(buttonByText(w, 'Continue')).not.toBeNull();
  });

  it('PHONE_IS_CLIENT returns to the add form', async () => {
    const { host } = mount('manager', { createStaff: () => problem('PHONE_IS_CLIENT') });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain("This number belongs to a client. A number can be a client's or a staff member's, not both."));
    expect(field(w, 'Full name in English').value).toBe('  New Person ');
    expect(buttonByText(w, 'Continue')).not.toBeNull();
  });

  it('a dropped connection then Confirm again sends the same body under the same key', async () => {
    let n = 0;
    const { host, call } = mount('manager', { createStaff: () => (n++ === 0 ? NETWORK : row('n', 20, 'New Person', ['trainer'])) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    await vi.waitFor(() => expect(confirmOff(w)).toBe(false));
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(2));
    const [a, b] = calls(call, 'createStaff') as [unknown[], unknown[]];
    expect(b[2]).toEqual(a[2]);
    expect(idemKey(b)).toBe(idemKey(a));
  });
});

async function openRoles(host: HTMLElement, id: string) {
  await click(tag(rowOf(host, id), 'staff-roles'));
  return dialog(host);
}
async function toRolesConfirm(host: HTMLElement) {
  const w = await openRoles(host, 's2');
  await click(chip(w, 'trainer'));
  await click(chip(w, 'consultant'));
  await typeText(field(w, 'Reason'), ' Moved to counselling ');
  await press(w, 'Continue');
  return w;
}

describe('change roles', () => {
  it('stars the roles heading and the reason', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openRoles(host, 's2');
    expect(must(w.querySelector('.st-choice .appt-lead'), 'role heading').querySelector('.field-required')).not.toBeNull();
    expectStarred(field(w, 'Reason'));
  });

  it('starts from the held roles and Continue stays off with no change', async () => {
    const { host, call } = mount('manager');
    await ready(host);
    const w = await openRoles(host, 's2');
    expect(chip(w, 'trainer').getAttribute('aria-pressed')).toBe('true');
    expect(chip(w, 'receptionist').getAttribute('aria-pressed')).toBe('true');
    expect(chip(w, 'consultant').getAttribute('aria-pressed')).toBe('false');
    expect(must(buttonByText(w, 'Continue'), 'Continue').disabled).toBe(true);
    await typeText(field(w, 'Reason'), 'Because');
    expect(must(buttonByText(w, 'Continue'), 'Continue').disabled).toBe(true);
    expect(calls(call, 'changeStaffRoles')).toHaveLength(0);
  });

  it('a held role the actor cannot grant is a locked chip that does not switch', async () => {
    const { host } = mount('manager', {}, [[row('s2', 12, 'Dana Coach', ['manager', 'trainer'])]]);
    await ready(host);
    const w = await openRoles(host, 's2');
    const locked = chip(w, 'manager');
    expect(locked.disabled).toBe(true);
    expect(locked.getAttribute('aria-pressed')).toBe('true');
    await click(locked);
    expect(locked.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows added and removed, then sends the diff with reason and version', async () => {
    const { host, call } = mount('manager', { changeStaffRoles: () => row('s2', 12, 'Dana Coach', ['receptionist', 'consultant'], { version: 4 }) });
    await ready(host);
    const w = await toRolesConfirm(host);
    expect(w.textContent).toContain('Roles added: Consultant');
    expect(w.textContent).toContain('Roles removed: Trainer');
    expect(calls(call, 'changeStaffRoles')).toHaveLength(0);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'changeStaffRoles')).toHaveLength(1));
    expect(calls(call, 'changeStaffRoles')[0]!.slice(0, 4)).toEqual([
      'changeStaffRoles',
      'b1',
      's2',
      { add: ['consultant'], remove: ['trainer'], reason: 'Moved to counselling', expected_version: 3 },
    ]);
    await vi.waitFor(() => expect(host.textContent).toContain('Roles updated'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('VERSION_CONFLICT reloads, returns to the form with the winner roles, and the next Confirm uses the new version and key', async () => {
    let n = 0;
    const winner = row('s2', 12, 'Dana Coach', ['trainer', 'consultant'], { version: 5 });
    const { host, call } = mount(
      'manager',
      { changeStaffRoles: () => (n++ === 0 ? problem('VERSION_CONFLICT') : row('s2', 12, 'Dana Coach', ['consultant'], { version: 6 })) },
      [ROWS(), [ROWS()[0]!, winner, ROWS()[2]!]],
    );
    await ready(host);
    const w = await toRolesConfirm(host);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('This was updated in the meantime'));
    await vi.waitFor(() => expect(chip(w, 'consultant').getAttribute('aria-pressed')).toBe('true'));
    expect(chip(w, 'trainer').getAttribute('aria-pressed')).toBe('true');
    expect(chip(w, 'receptionist').getAttribute('aria-pressed')).toBe('false');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'changeStaffRoles')).toHaveLength(2));
    const [first, second] = calls(call, 'changeStaffRoles') as [unknown[], unknown[]];
    expect((first[3] as { expected_version: number }).expected_version).toBe(3);
    expect(second[3]).toEqual({ add: [], remove: ['trainer'], reason: 'Moved to counselling', expected_version: 5 });
    expect(idemKey(second)).not.toBe(idemKey(first));
  });

  it('ROLE_GRANT_FORBIDDEN shows its text, turns Confirm off and reloads the list', async () => {
    const { host, call } = mount('manager', { changeStaffRoles: () => problem('ROLE_GRANT_FORBIDDEN', 403) });
    await ready(host);
    const w = await toRolesConfirm(host);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('You are not allowed to grant or remove this role.'));
    expect(confirmOff(w)).toBe(true);
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });
});

describe('access switch', () => {
  const sw = (host: ParentNode, id = 's2') => tag(rowOf(host, id), 'staff-access');

  it('turning off loads the count, asks, then sends off with the version', async () => {
    const { host, call } = mount('manager', {
      staffFutureAppointments: () => ({ count: 4 }),
      setStaffAccess: () => row('s2', 12, 'Dana Coach', ['trainer', 'receptionist'], { version: 4, access: 'off' }),
    });
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    const w = dialog(host);
    expect(calls(call, 'staffFutureAppointments')[0]!.slice(0, 4)).toEqual(['staffFutureAppointments', 'b1', 's2', 'manager']);
    expect(w.textContent).toContain("Turn off Dana Coach's access?");
    expect(w.textContent).toContain('signed out of this branch on every device');
    expect(w.textContent).toContain('Future appointments that stay booked: 4');
    expect(calls(call, 'setStaffAccess')).toHaveLength(0);
    await press(w, 'Turn off');
    await vi.waitFor(() => expect(calls(call, 'setStaffAccess')).toHaveLength(1));
    expect(calls(call, 'setStaffAccess')[0]!.slice(0, 4)).toEqual(['setStaffAccess', 'b1', 's2', { access: 'off', expected_version: 3 }]);
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    expect(host.querySelector('dialog[open]:not(.feedback)')).toBeNull();
  });

  it('a count that fails to load still opens the dialog, without the count line', async () => {
    const { host } = mount('manager', { staffFutureAppointments: () => problem('INTERNAL', 500) });
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    expect(dialog(host).textContent).toContain("Turn off Dana Coach's access?");
    expect(dialog(host).textContent).not.toContain('Future appointments that stay booked');
  });

  it('Cancel sends nothing and the switch stays on', async () => {
    const { host, call } = mount('manager', { staffFutureAppointments: () => ({ count: 0 }) });
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    await press(dialog(host), 'Cancel');
    expect(calls(call, 'setStaffAccess')).toHaveLength(0);
    expect(sw(host).getAttribute('aria-checked')).toBe('true');
  });

  it('turning on sends on at once, with no count and no dialog', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount('manager', { setStaffAccess: () => row('s2', 12, 'Dana Coach', ['trainer'], { version: 8 }) }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(calls(call, 'setStaffAccess')).toHaveLength(1));
    expect(calls(call, 'setStaffAccess')[0]!.slice(0, 4)).toEqual(['setStaffAccess', 'b1', 's2', { access: 'on', expected_version: 7 }]);
    expect(calls(call, 'staffFutureAppointments')).toHaveLength(0);
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('the switch is disabled while saving', async () => {
    let release: (v: unknown) => void = () => {};
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off' })]];
    const { host } = mount('manager', { setStaffAccess: () => new Promise((r) => (release = r)) }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect((sw(host) as HTMLButtonElement).disabled).toBe(true));
    await act(async () => release(row('s2', 12, 'Dana Coach', ['trainer'], { version: 4 })));
  });

  it('VERSION_CONFLICT reloads the list and shows the conflict text', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off' })]];
    const { host, call } = mount('manager', { setStaffAccess: () => problem('VERSION_CONFLICT') }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(host.textContent).toContain('This was updated in the meantime'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('a server refusal when turning off shows its text in the window', async () => {
    const { host } = mount('manager', { staffFutureAppointments: () => ({ count: 1 }), setStaffAccess: () => problem('ROLE_GRANT_FORBIDDEN', 403) });
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    await press(dialog(host), 'Turn off');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain('You are not allowed to grant or remove this role.'));
  });
});

describe('moving a client to staff (D500)', () => {
  const CLIENT = { member_id: 'm9', name: 'Dana Levi', workouts_left: 5 };
  const needsMove = { ok: false, problem: { status: 409, code: 'CLIENT_MOVE_CONFIRMATION_REQUIRED', fieldErrors: [], client: CLIENT } };
  const sw = (host: ParentNode, id = 's2') => tag(rowOf(host, id), 'staff-access');
  /** Answers the confirmation request until the body carries move_client, then the row. */
  const unlessMoved = (done: () => unknown, bodyAt = 1) => (...a: unknown[]) => ((a[bodyAt] as { move_client?: boolean }).move_client ? done() : needsMove);
  const moveTitle = 'Move Dana Levi to staff?';

  it('a staff create answered CLIENT_MOVE_CONFIRMATION_REQUIRED shows the move confirmation with the client name and count, and Move to staff resends with move_client true', async () => {
    const { host, call } = mount('manager', { createStaff: unlessMoved(() => row('n', 20, 'New Person', ['trainer'])) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    const m = dialog(host);
    expect(m.textContent).toContain('5 workouts are frozen');
    expect(m.textContent).not.toContain('Confirm to move it to staff.');
    expect(calls(call, 'createStaff')).toHaveLength(1);
    expect(calls(call, 'createStaff')[0]![2]).not.toHaveProperty('move_client');
    await press(m, 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(2));
    expect(calls(call, 'createStaff')[1]![2]).toEqual({ name_en: 'New Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'], move_client: true });
    expect(idemKey(calls(call, 'createStaff')[1]!)).not.toBe(idemKey(calls(call, 'createStaff')[0]!));
    await vi.waitFor(() => expect(host.textContent).toContain('Staff member added'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('a lost answer to the confirmed move keeps the move dialog, and Move to staff again resends the same body under the same key', async () => {
    let moves = 0;
    const { host, call } = mount('manager', {
      createStaff: (...a: unknown[]) => {
        if (!(a[1] as { move_client?: boolean }).move_client) return needsMove;
        moves += 1;
        return moves === 1 ? NETWORK : row('n', 20, 'New Person', ['trainer']);
      },
    });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(2));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(3));
    expect(calls(call, 'createStaff')[2]![2]).toEqual({ name_en: 'New Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'], move_client: true });
    expect(idemKey(calls(call, 'createStaff')[2]!)).toBe(idemKey(calls(call, 'createStaff')[1]!));
    await vi.waitFor(() => expect(host.textContent).toContain('Staff member added'));
  });

  it('cancelling the move confirmation leaves the form as typed and sends nothing more', async () => {
    const { host, call } = mount('manager', { createStaff: unlessMoved(() => row('n', 20, 'New Person', ['trainer'])) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Cancel');
    const back = dialog(host);
    expect(back.textContent).not.toContain(moveTitle);
    expect(field(back, 'Full name in English').value).toBe('  New Person ');
    expect(field(back, 'Phone').value).toBe('050-123 4567');
    expect(chip(back, 'trainer').getAttribute('aria-pressed')).toBe('true');
    expect(calls(call, 'createStaff')).toHaveLength(1);
  });

  it('adding a first role to a person whose phone is a client sends move_client after the same confirmation', async () => {
    const { host, call } = mount('manager', { changeStaffRoles: unlessMoved(() => row('s2', 12, 'Dana Coach', ['trainer', 'consultant'], { version: 4 }), 2) });
    await ready(host);
    await click(tag(rowOf(host, 's2'), 'staff-roles'));
    const w = dialog(host);
    await click(chip(w, 'consultant'));
    await typeText(field(w, 'Reason'), 'Joined sales');
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'changeStaffRoles')).toHaveLength(2));
    expect(calls(call, 'changeStaffRoles')[1]![3]).toMatchObject({ add: ['consultant'], move_client: true, expected_version: 3 });
    await vi.waitFor(() => expect(host.textContent).toContain('Roles updated'));
  });

  it('turning access on answered CLIENT_MOVE_CONFIRMATION_REQUIRED shows the same confirmation, then resends with move_client', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount(
      'manager',
      { setStaffAccess: unlessMoved(() => row('s2', 12, 'Dana Coach', ['trainer'], { version: 8 })) },
      lists,
    );
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    expect(dialog(host).textContent).toContain('5 workouts are frozen');
    expect(host.textContent).not.toContain('Confirm to move it to staff.');
    await press(dialog(host), 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'setStaffAccess')).toHaveLength(2));
    expect(calls(call, 'setStaffAccess')[1]!.slice(0, 4)).toEqual(['setStaffAccess', 'b1', 's2', { access: 'on', expected_version: 7, move_client: true }]);
    await vi.waitFor(() => expect(host.querySelector('dialog[open]:not(.feedback)')).toBeNull());
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(3));
  });

  it('one frozen workout shows the singular move question', async () => {
    const one = { ok: false, problem: { status: 409, code: 'CLIENT_MOVE_CONFIRMATION_REQUIRED', fieldErrors: [], client: { ...CLIENT, workouts_left: 1 } } };
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host } = mount('manager', { setStaffAccess: () => one }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    expect(dialog(host).textContent).toContain('1 workout is frozen');
    expect(dialog(host).textContent).not.toContain('1 workouts');
  });

  it('cancelling the access move confirmation sends nothing and the switch stays off', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount('manager', { setStaffAccess: () => needsMove }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Cancel');
    expect(host.querySelector('dialog[open]:not(.feedback)')).toBeNull();
    expect(calls(call, 'setStaffAccess')).toHaveLength(1);
    expect(sw(host).getAttribute('aria-checked')).toBe('false');
  });

  it('a staff create answered CLIENT_LINKED_TO_PARTNER shows its text, no move question, and returns to the add form (D501)', async () => {
    const { host, call } = mount('manager', { createStaff: () => problem('CLIENT_LINKED_TO_PARTNER') });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain('Remove the link before moving the number to staff.'));
    expect(dialog(host).textContent).not.toContain(moveTitle);
    expect(calls(call, 'createStaff')).toHaveLength(1);
    // the refusal is about the number, so Confirm again could only repeat it: back to the form, like PHONE_IS_CLIENT
    expect(buttonByText(w, 'Continue')).not.toBeNull();
  });

  it('turning access on answered CLIENT_LINKED_TO_PARTNER shows its text and no move question (D501)', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount('manager', { setStaffAccess: () => problem('CLIENT_LINKED_TO_PARTNER') }, lists);
    await ready(host);
    await click(sw(host));
    await vi.waitFor(() => expect(host.textContent).toContain('Remove the link before moving the number to staff.'));
    expect(host.textContent).not.toContain(moveTitle);
    expect(calls(call, 'setStaffAccess')).toHaveLength(1);
  });
});
