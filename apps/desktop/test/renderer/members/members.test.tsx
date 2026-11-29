import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment, Member } from '@omni/api-contract';
import { OpenMemberContext } from '../../../src/renderer/app/openMember';
import { Providers } from '../../../src/renderer/app/Providers';
import { DetailPane } from '../../../src/renderer/calendar/DetailPane';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { booked, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { appt, flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByLabel, buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

const dana = member({ id: 'M1', display_name: 'Dana Levi' });
const omer = member({ id: 'M2', display_name: 'Omer Bar', phone_e164: '+972501111111', active: false, bookable: false });

function mount(role: 'trainer' | 'manager' | 'receptionist' | 'consultant', handlers: Record<string, Handler> = {}, props: { selectedId?: string; onOpenAppointment?: (a: Appointment) => void } = {}) {
  const call = installApi({
    members: () => ({ data: [dana, omer], next_cursor: null }),
    member: (_b, id) => [dana, omer].find((m) => m.id === id) as Member,
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId="S1" {...props} />
    </Providers>,
  );
  return { host, call };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const option = (host: ParentNode, name: string) =>
  must([...host.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(name)), `option ${name}`);

describe('members section', () => {
  it('the_title_carries_the_group_icon_D437', async () => {
    const { host } = mount('manager');
    await flush();
    expect(host.querySelector('h1 > svg[data-icon="users"]')).not.toBeNull();
  });

  it('a trainer sees only their trainees until All is on', async () => {
    const { host, call } = mount('trainer');
    await flush();
    expect(calls(call, 'members')[0]).toEqual(['members', 'b1', 'trainer', { assigned_trainer_id: 'S1' }]);
    await click(must(host.querySelector('input[type="checkbox"]'), 'All switch'));
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'trainer', {}]);
    await click(host.querySelector('input[type="checkbox"]'));
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'trainer', { assigned_trainer_id: 'S1' }]);
  });

  it('other roles have no All switch and list everyone', async () => {
    const { host, call } = mount('manager');
    await flush();
    expect(host.querySelector('.ml-all:not(.ml-inactive) input')).toBeNull();
    expect(calls(call, 'members')[0]).toEqual(['members', 'b1', 'manager', {}]);
  });

  it('search after 250 ms', async () => {
    const { host, call } = mount('manager');
    await flush();
    const before = calls(call, 'members').length;
    await typeInto(host.querySelector('input[type="search"], input[role="searchbox"]'), 'da');
    await wait(100);
    expect(calls(call, 'members').length).toBe(before);
    await wait(220);
    await flush();
    expect(calls(call, 'members').length).toBe(before + 1);
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'manager', { search: 'da' }]);
  });

  it('a list with a next cursor shows Load more and appends the next page', async () => {
    const third = member({ id: 'M3', display_name: 'Noa Katz', phone_e164: '+972502222222' });
    const members = (_b: unknown, _r: unknown, q?: unknown) =>
      (q as { cursor?: string } | undefined)?.cursor === 'c1' ? { data: [third], page: { has_more: false, next_cursor: null } } : { data: [dana, omer], page: { has_more: true, next_cursor: 'c1' } };
    const { host, call } = mount('manager', { members });
    await flush();
    expect(host.querySelectorAll('[role="option"]').length).toBe(2);
    await click(must(buttonByText(host, 'Load more'), 'Load more'));
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'manager', { cursor: 'c1' }]);
    expect(host.querySelectorAll('[role="option"]').length).toBe(3);
    option(host, 'Dana Levi');
    expect(option(host, 'Noa Katz').textContent).toContain('050-222-2222');
    expect(buttonByText(host, 'Load more')).toBeNull();
  });

  it('a search resets the cursor', async () => {
    const members = (_b: unknown, _r: unknown, q?: unknown) =>
      (q as { search?: string } | undefined)?.search ? { data: [dana], page: { has_more: false, next_cursor: null } } : { data: [dana, omer], page: { has_more: true, next_cursor: 'c1' } };
    const { host, call } = mount('manager', { members });
    await flush();
    await typeInto(host.querySelector('input[type="search"], input[role="searchbox"]'), 'da');
    await wait(320);
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'manager', { search: 'da' }]);
    expect(host.querySelectorAll('[role="option"]').length).toBe(1);
    expect(buttonByText(host, 'Load more')).toBeNull();
  });

  it('picking a member shows their page beside the list', async () => {
    const { host, call } = mount('manager');
    await flush();
    await click(option(host, 'Dana Levi'));
    await flush();
    expect(calls(call, 'member')[0]).toEqual(['member', 'b1', 'M1', 'manager']);
    const pane = must(host.querySelector<HTMLElement>('[data-testid="member-pane"]'), 'member pane');
    expect(pane.querySelector('h2')?.textContent).toBe('Dana Levi');
    expect(pane.textContent).toContain('050-123-4567');
    expect(host.querySelectorAll('[role="option"]').length).toBe(2);
  });

  it('the list row takes the count the member page reads, so a package write is not stale in the list', async () => {
    // The list was read before the change (a write in this window or another desk PC); the page's read is newer.
    const fresh = member({ id: 'M1', display_name: 'Dana Levi', credit: { available: 6, expired_unused: 0, override_consumptions: 0, bought: true } });
    const listed = member({ id: 'M1', display_name: 'Dana Levi', credit: { available: 5, expired_unused: 0, override_consumptions: 0, bought: true } });
    const { host } = mount('manager', { member: () => fresh, members: () => ({ data: [listed, omer], next_cursor: null }) });
    await flush();
    expect(option(host, 'Dana Levi').textContent).toContain('Personal: 5');
    await click(option(host, 'Dana Levi'));
    await flush();
    expect(option(host, 'Dana Levi').textContent).toContain('Personal: 6');
    expect(host.querySelectorAll('[role="option"]').length).toBe(2);
  });

  it('opens the member given by selectedId', async () => {
    const { host } = mount('manager', {}, { selectedId: 'M2' });
    await flush();
    expect(host.querySelector('[data-testid="member-pane"] h2')?.textContent).toBe('Omer Bar');
  });

  it('arrow keys move in the list, Enter opens', async () => {
    const { host, call } = mount('manager');
    await flush();
    const list = must(host.querySelector<HTMLElement>('[role="listbox"]'), 'list');
    const key = (k: string) => act(async () => void list.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    await key('ArrowDown');
    await key('ArrowDown');
    expect(option(host, 'Omer Bar').dataset.active).toBeDefined();
    await key('ArrowUp');
    expect(option(host, 'Dana Levi').dataset.active).toBeDefined();
    await key('Enter');
    await flush();
    expect(calls(call, 'member')[0]).toEqual(['member', 'b1', 'M1', 'manager']);
  });

  it('an inactive member is marked', async () => {
    const { host } = mount('manager');
    await flush();
    expect(option(host, 'Omer Bar').textContent).toContain('Inactive');
    expect(option(host, 'Dana Levi').textContent).not.toContain('Inactive');
    await click(option(host, 'Omer Bar'));
    await flush();
    expect(host.querySelector('[data-testid="member-pane"]')?.textContent).toContain('Inactive');
  });

  it('the three pencils carry their own labels', async () => {
    const m = mount('manager', {}, { selectedId: 'M1' });
    await flush();
    for (const label of ['Edit details', 'Change trainer', 'Change assigned consultant']) {
      const all = [...m.host.querySelectorAll(`button[aria-label="${label}"]`)] as HTMLButtonElement[];
      expect(all, label).toHaveLength(1);
      expect(all[0]!.textContent).toBe('');
      expect(all[0]!.hasAttribute('title')).toBe(false);
    }
  });

  it('a receptionist sees no Change trainer button, a manager does', async () => {
    const r = mount('receptionist', {}, { selectedId: 'M1' });
    await flush();
    expect(buttonByLabel(r.host, 'Change trainer')).toBeNull();
    expect(buttonByLabel(r.host, 'Change assigned consultant')).not.toBeNull();
    cleanup();
    const m = mount('manager', {}, { selectedId: 'M1' });
    await flush();
    expect(buttonByLabel(m.host, 'Change trainer')).not.toBeNull();
    expect(m.host.textContent).toContain('Standing Weekly Times');
  });

  it('a failed read shows a banner and Retry reads again', async () => {
    let n = 0;
    const { host, call } = mount('manager', {
      member: () => (n++ === 0 ? { ok: false, network: true } : dana),
    }, { selectedId: 'M1' });
    await flush();
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click(buttonByText(host, 'Try again'));
    await flush();
    expect(calls(call, 'member').length).toBe(2);
    expect(host.querySelector('[data-testid="member-pane"] h2')?.textContent).toBe('Dana Levi');
  });
});

describe('member page: upcoming and Book', () => {
  const upcoming = booked('U1', { starts_at: '2026-10-26T07:00:00Z', ends_at: '2026-10-26T08:00:00Z' });

  it('the member page lists their upcoming appointments', async () => {
    const onOpen = vi.fn();
    const { host, call } = mount('manager', { appointments: () => ({ data: [upcoming], next_cursor: null }) }, { selectedId: 'M1', onOpenAppointment: onOpen });
    await flush();
    expect(calls(call, 'appointments')[0]).toEqual(['appointments', 'b1', 'manager', { member_id: 'M1', view: 'upcoming', limit: 20 }]);
    const section = must(host.querySelector<HTMLElement>('[data-testid="section-upcoming"]'), 'upcoming');
    expect(section.textContent).toContain('Upcoming Appointments');
    await click(must(section.querySelector('button.mp-appt'), 'row'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'U1' }));
  });

  it('says so when there are none', async () => {
    const { host } = mount('manager', {}, { selectedId: 'M1' });
    await flush();
    expect(host.querySelector('[data-testid="section-upcoming"]')?.textContent).toContain('There are no upc');
  });

  it('Book opens the booking dialog with the member filled in', async () => {
    const { host, call } = mount('manager', {}, { selectedId: 'M1' });
    await flush();
    await click(buttonByText(host, 'Book an appointment'));
    await flush();
    const dlg = must(host.querySelector<HTMLDialogElement>('dialog[aria-label="Book an Appointment"]'), 'book dialog');
    expect((dlg.querySelector('[role="combobox"]') as HTMLInputElement).value).toBe('Dana Levi');
    expect(calls(call, 'book')).toHaveLength(0);
  });

  it('an inactive member has no Book button', async () => {
    const { host } = mount('manager', {}, { selectedId: 'M2' });
    await flush();
    expect(buttonByText(host, 'Book an appointment')).toBeNull();
  });

  it('a trainer books only for their own trainee', async () => {
    const mine = mount('trainer', {}, { selectedId: 'M1' }); // assigned trainer S1 = ownStaffId
    await flush();
    expect(buttonByText(mine.host, 'Book an appointment')).not.toBeNull();
    cleanup();
    const other = mount('trainer', { member: () => member({ assigned_trainer: { staff_id: 'S2', display_name: 'Eli' } }) }, { selectedId: 'M1' });
    await flush();
    expect(buttonByText(other.host, 'Book an appointment')).toBeNull();
  });
});

describe('detail pane links to the member page', () => {
  it("DetailPane's member name opens the member page", async () => {
    installApi({ appointment: () => booked('A1', { partner_member_id: 'M7', partner_display_name: 'Partner P' }) });
    const open = vi.fn();
    const host = render(
      <Providers me={en}>
        <OpenMemberContext.Provider value={open}>
          <DetailPane appt={appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z', { id: 'A1', member: { id: 'M1', display_name: 'Dana Levi' } })} branchId="b1" role="manager" staff={powersOf("manager")} onClose={() => {}} />
        </OpenMemberContext.Provider>
      </Providers>,
    );
    await flush();
    await click(buttonByText(host, 'Dana Levi'));
    expect(open).toHaveBeenCalledWith('M1');
    await click(buttonByText(host, 'Partner P'));
    expect(open).toHaveBeenLastCalledWith('M7');
  });
});

describe('member administration in the list', () => {
  it('the inactive switch shows only with setsActivity and sends active: false', async () => {
    const trainer = mount('trainer');
    await flush();
    expect(trainer.host.querySelector('[data-testid="members-inactive"]')).toBeNull();
    cleanup();
    const { host, call } = mount('manager');
    await flush();
    await click(must(host.querySelector('[data-testid="members-inactive"]'), 'inactive switch'));
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'manager', { active: false }]);
    await click(host.querySelector('[data-testid="members-inactive"]'));
    await flush();
    expect(calls(call, 'members').at(-1)).toEqual(['members', 'b1', 'manager', {}]);
  });

  it('a trainer sees no register button; a receptionist does (D466)', async () => {
    const t = mount('trainer');
    await flush();
    expect(t.host.querySelector('[data-testid="members-register"]')).toBeNull();
    cleanup();
    const r = mount('receptionist');
    await flush();
    expect(r.host.querySelector('[data-testid="members-register"]')).not.toBeNull();
  });

  it('the list reads again after a registration', async () => {
    const registered = member({ id: 'M9', display_name: 'New Person', phone_e164: '+972521234567', active: false, version: 1 });
    let n = 0;
    const { host, call } = mount('receptionist', {
      members: () => ({ data: ++n > 1 ? [dana, registered] : [dana], next_cursor: null }),
      registerMember: () => registered,
      member: () => registered,
    });
    await flush();
    await click(must(host.querySelector('[data-testid="members-register"]'), 'Register button'));
    await typeInto(host.querySelector('[data-testid="register-name-first-en"]'), 'New');
    await typeInto(host.querySelector('[data-testid="register-name-last-en"]'), 'Person');
    await typeInto(host.querySelector('[data-testid="register-phone"]'), '0521234567');
    await typeInto(host.querySelector('[data-testid="register-client"]'), '12345');
    await click(host.querySelector('[data-testid="register-continue"]'));
    await click(host.querySelector('[data-testid="register-confirm"]'));
    await flush();
    await flush();
    expect(calls(call, 'members').length).toBe(2);
    expect(option(host, 'New Person')).toBeTruthy();
  });

  it('a duplicate-phone lookup that answers after Cancel opens nothing, also not over a newly opened Register', async () => {
    let answer!: (v: unknown) => void;
    const { host } = mount('receptionist', {
      members: (_b, _r, q) =>
        q && typeof q === 'object' && 'phone_e164' in q ? new Promise((r) => (answer = r)) : { data: [dana, omer], next_cursor: null },
      registerMember: () => ({ ok: false, problem: { status: 409, code: 'PHONE_ALREADY_REGISTERED', fieldErrors: [] } }),
    });
    await flush();
    await click(must(host.querySelector('[data-testid="members-register"]'), 'Register button'));
    await typeInto(host.querySelector('[data-testid="register-name-first-en"]'), 'New');
    await typeInto(host.querySelector('[data-testid="register-name-last-en"]'), 'Person');
    await typeInto(host.querySelector('[data-testid="register-phone"]'), '0501234567');
    await typeInto(host.querySelector('[data-testid="register-client"]'), '12345');
    await click(host.querySelector('[data-testid="register-continue"]'));
    await click(host.querySelector('[data-testid="register-confirm"]'));
    await flush();
    await click(must(host.querySelector('[data-testid="register-open-existing"]'), 'open existing'));
    await click(must(buttonByText(must(host.querySelector('[data-testid="register-dialog"]')?.closest('dialog'), 'dialog'), 'Cancel'), 'cancel'));
    await flush();
    expect(host.querySelector('[data-testid="register-dialog"]')).toBeNull();
    await click(must(host.querySelector('[data-testid="members-register"]'), 'Register button'));
    await typeInto(host.querySelector('[data-testid="register-name-first-en"]'), 'Someone');
    await act(async () => answer({ ok: true, data: { data: [dana], next_cursor: null } }));
    await flush();
    expect(host.querySelector('[data-testid="member-pane"]')).toBeNull();
    expect((host.querySelector('[data-testid="register-name-first-en"]') as HTMLInputElement | null)?.value).toBe('Someone');
  });

  it('the list reads again after an activity write', async () => {
    const { host, call } = mount('manager', { setMemberActivity: () => ({ ...dana, active: false }) as Member }, { selectedId: 'M1' });
    await flush();
    const before = calls(call, 'members').length;
    await click(must(buttonByText(host.querySelector('[data-testid="section-membership"]')!, 'Deactivate membership'), 'deactivate'));
    const area = must(host.querySelector('textarea'), 'reason');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'left');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(must(buttonByText(host, 'Confirm'), 'confirm'));
    await flush();
    await flush();
    expect(calls(call, 'members').length).toBeGreaterThan(before);
  });
});

describe('the member page details (D464, D467)', () => {
  const show = async (over: Partial<Member>) => {
    const { host } = mount('manager', { member: () => member({ id: 'M1', ...over }) }, { selectedId: 'M1' });
    await flush();
    return host;
  };
  const section = (host: HTMLElement) => must(host.querySelector<HTMLElement>('[data-testid="section-state"]'), 'state section');

  it('shows gender, age, birth date as a long date and the email as plain text', async () => {
    const host = await show({ gender: 'female', age: 26, birth_date: '2000-06-15', email: 'dana@example.com' } as Partial<Member>);
    const s = section(host);
    expect(s.textContent).toContain('Female');
    expect(s.textContent).toContain('Age 26');
    expect((s.textContent ?? '').replace(/[⁦⁩]/g, '')).toMatch(/June 15, 2000|15 June 2000/);
    expect(s.textContent).not.toContain('2000-06-15');
    expect(s.textContent).toContain('dana@example.com');
  });

  it('shows gender and age only when the document carries no birth date or email (D467)', async () => {
    const host = await show({ gender: 'male', age: 31 } as Partial<Member>);
    const s = section(host);
    expect(s.textContent).toContain('Male');
    expect(s.textContent).toContain('Age 31');
    expect(s.textContent).not.toContain('Birth date');
    expect(s.textContent).not.toContain('Email');
  });

  it('shows the email as read-only text with no edit action and no form-of-address line', async () => {
    const host = await show({ gender: 'female', age: 26, email: 'dana@example.com', form_of_address: 'feminine' } as Partial<Member>);
    const s = section(host);
    expect(s.textContent).not.toContain('Form of address');
    expect([...s.querySelectorAll('input')].some((i) => i.value === 'dana@example.com')).toBe(false);
    const line = must([...s.querySelectorAll('p')].find((p) => p.textContent?.includes('dana@example.com')), 'email line');
    expect(line.querySelector('button, a, input')).toBeNull();
  });
});
