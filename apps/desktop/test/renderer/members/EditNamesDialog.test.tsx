// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, StaffRow } from '@omni/api-contract';
import { staffPowers } from '@omni/client-core/staff';
import { Providers } from '../../../src/renderer/app/Providers';
import { EditNamesDialog } from '../../../src/renderer/members/EditNamesDialog';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { StaffPage } from '../../../src/renderer/staff/StaffPage';
import { en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { cleanup, click, expectNotStarred, expectStarred, render, setNavigatorLanguage, stubMatchMedia, typeHalfDate, typeInto } from '../helpers';
import { powersOf } from '../powers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A member with a Hebrew and an English name in two parts (Q1). */
const PAIR = { name_he: 'דנה לוי', name_en: 'Dana Levi', first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' };
const problem = (code: string, status = 409) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const id = (host: ParentNode, tid: string) => host.querySelector<HTMLElement>(`[data-testid="${tid}"]`);
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'dialog');
/** The open staff card of Dana (the staff form lives there since S06). */
const pan = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-staff="s2"] [data-testid="staff-row-open"]'), 'staff card');

function mountMember(role: 'manager' | 'trainer', over: Partial<Member> = {}, handlers: Record<string, Handler> = {}, staff = powersOf(role), own = 'S9') {
  let live: Partial<Member> = {};
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', ...over, ...live }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={staff} ownStaffId={own} selectedId="M1" />
    </Providers>,
  );
  return { host, call, setLive: (v: Partial<Member>) => void (live = v) };
}

describe('the names dialog on the member page', () => {
  it('saves the English name beside a mixed-script Hebrew name', async () => {
    const { host, call } = mountMember('manager', { name_he: 'דנה Cohen', first_name_he: 'דנה', last_name_he: 'Cohen', display_name: 'דנה Cohen' } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    expect((id(dlg(host), 'edit-names-first-he') as HTMLInputElement).value).toBe('דנה');
    expect((id(dlg(host), 'edit-names-last-he') as HTMLInputElement).value).toBe('Cohen');
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Dana');
    await typeInto(id(dlg(host), 'edit-names-last-en'), 'Cohen');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    const sent = calls(call, 'updateMemberNames')[0]!;
    expect(sent.slice(1, 4)).toEqual([
      'b1',
      'M1',
      { first_name_he: 'דנה', last_name_he: 'Cohen', first_name_en: 'Dana', last_name_en: 'Cohen', expected_member_version: 3 },
    ]);
  });

  it('saves the English name beside a one-word Hebrew name', async () => {
    const { host, call } = mountMember('manager', { name_he: 'דנה', first_name_he: 'דנה', display_name: 'דנה' } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Dana');
    await typeInto(id(dlg(host), 'edit-names-last-en'), 'Levi');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')[0]![3]).toEqual({
      first_name_he: 'דנה',
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Levi',
      expected_member_version: 3,
    });
  });

  it('editing the one-word Hebrew name asks for its last name', async () => {
    const { host, call } = mountMember('manager', { name_he: 'דנה', first_name_he: 'דנה', display_name: 'דנה' } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    // the empty last name of the stored one-word name is starred before anything is typed
    expectStarred(id(dlg(host), 'edit-names-last-he'));
    await typeInto(id(dlg(host), 'edit-names-first-he'), 'דני');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(id(dlg(host), 'edit-names-last-he')!.closest('.field')!.textContent).toContain('Enter a last name.');
    await typeInto(id(dlg(host), 'edit-names-last-he'), 'לוי');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')[0]![3]).toMatchObject({ first_name_he: 'דני', last_name_he: 'לוי', first_name_en: null, last_name_en: null });
  });

  it('stars all four parts while empty, drops the stars of the other language once one is typed, and not the gender or birth date (D503)', async () => {
    const { host } = mountMember('manager');
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    const d = dlg(host);
    const part = (p: string) => id(d, `edit-names-${p}`);
    for (const p of ['first-he', 'last-he', 'first-en', 'last-en']) expectStarred(part(p));
    await typeInto(part('first-he'), 'דנה');
    expectStarred(part('first-he'));
    expectStarred(part('last-he'));
    expectNotStarred(part('first-en'));
    expectNotStarred(part('last-en'));
    await typeInto(part('first-he'), '');
    expectStarred(part('first-en'));
    expectStarred(part('last-en'));
    expectNotStarred(id(d, 'edit-details-birth-date'));
    expect(d.querySelector('.appt-lead .field-required')).toBeNull();
  });

  it('sends null for a cleared field and refuses both empty', async () => {
    const { host, call } = mountMember('manager', { ...PAIR } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    for (const p of ['first-he', 'last-he', 'first-en', 'last-en']) await typeInto(id(dlg(host), `edit-names-${p}`), '');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(id(dlg(host), 'names-missing')).not.toBeNull();
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Dana');
    await typeInto(id(dlg(host), 'edit-names-last-en'), 'Levi');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')[0]![3]).toEqual({
      first_name_he: null,
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Levi',
      expected_member_version: 3,
    });
  });

  it('a version conflict reads the member again and the next press sends the new version', async () => {
    let n = 0;
    const { host, call, setLive } = mountMember('manager', { ...PAIR } as Partial<Member>, {
      updateMemberNames: () => (n++ === 0 ? problem('VERSION_CONFLICT') : member({ id: 'M1', version: 8 })),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    setLive({ version: 7 });
    expect((id(dlg(host), 'edit-names-first-en') as HTMLInputElement).value).toBe('Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    const sent = calls(call, 'updateMemberNames');
    expect(sent[sent.length - 1]![3]).toMatchObject({ first_name_en: 'Danny', last_name_en: 'Levi', expected_member_version: 7 });
  });

  it('after the member is read again with another English name, an untouched English name is not sent back as the old one', async () => {
    let n = 0;
    const { host, call, setLive } = mountMember('manager', { ...PAIR } as Partial<Member>, {
      updateMemberDetails: () => (n++ === 0 ? problem('VERSION_CONFLICT') : member({ id: 'M1', version: 8 })),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    setLive({ name_en: 'Danny Levi', first_name_en: 'Danny', version: 7 } as Partial<Member>);
    await click(id(dlg(host), 'edit-details-gender-female'));
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect((id(dlg(host), 'edit-names-first-en') as HTMLInputElement).value).toBe('Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(calls(call, 'updateMemberDetails')[1]![3]).toEqual({ gender: 'female', birth_date: null, expected_version: 7 });
  });

  it('shows NAME_INVALID in the dialog', async () => {
    const { host } = mountMember('manager', { ...PAIR } as Partial<Member>, { updateMemberNames: () => problem('NAME_INVALID', 400) });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(dlg(host).textContent).toContain('The name is not valid.');
  });

  it('hides for a member (no permission) and for a trainer on another trainer\'s trainee', async () => {
    const a = mountMember('manager', {}, {}, staffPowers([], 'member'));
    await flush();
    expect(id(a.host, 'member-edit-names')).toBeNull();
    cleanup();
    // The fixture member's trainer is S1.
    const b = mountMember('trainer', {}, {}, powersOf('trainer'), 'S2');
    await flush();
    expect(id(b.host, 'member-edit-names')).toBeNull();
    cleanup();
    const c = mountMember('trainer', {}, {}, powersOf('trainer'), 'S1');
    await flush();
    expect(id(c.host, 'member-edit-names')).not.toBeNull();
  });
});

describe('the details dialog on the member page (D467)', () => {
  it('is titled Edit details and offers names, gender and birth date but no email field', async () => {
    const { host } = mountMember('manager', { name_en: 'Dana', gender: 'female', birth_date: '2000-06-15', email: 'dana@example.com' } as Partial<Member>);
    await flush();
    expect(id(host, 'member-edit-names')!.getAttribute('aria-label')).toBe('Edit details');
    expect(id(host, 'member-edit-names')!.textContent).toBe('');
    expect(id(host, 'member-edit-names')!.hasAttribute('title')).toBe(false);
    const head = host.querySelector('.mp-head')!;
    expect(head.querySelector('h2.mp-name')!.compareDocumentPosition(id(host, 'member-edit-names')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.contains(id(host, 'member-edit-names'))).toBe(true);
    await click(id(host, 'member-edit-names'));
    await flush();
    const d = dlg(host);
    expect(d.getAttribute('aria-label')).toContain('Details');
    expect(id(d, 'edit-details-gender-female')!.getAttribute('aria-pressed')).toBe('true');
    expect((id(d, 'edit-details-birth-date') as HTMLInputElement).value).toBe('2000-06-15');
    expect(d.querySelector('input[type="email"], [data-testid*="email"]')).toBeNull();
    expect(d.textContent).not.toContain('Email');
  });

  it('edit details dialog sends names then details with one expected_version chain', async () => {
    const order: string[] = [];
    const { host, call } = mountMember('manager', { ...PAIR } as Partial<Member>, {
      updateMemberNames: () => (order.push('names'), member({ id: 'M1', version: 4 })),
      updateMemberDetails: () => (order.push('details'), member({ id: 'M1', version: 5 })),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-first-en'), 'Danny');
    await click(id(dlg(host), 'edit-details-gender-female'));
    await typeInto(id(dlg(host), 'edit-details-birth-date'), '2000-06-15');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(order).toEqual(['names', 'details']);
    expect(calls(call, 'updateMemberNames')[0]!.slice(1, 4)).toEqual(['b1', 'M1', { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Danny', last_name_en: 'Levi', expected_member_version: 3 }]);
    expect(calls(call, 'updateMemberDetails')[0]!.slice(1, 4)).toEqual(['b1', 'M1', { gender: 'female', birth_date: '2000-06-15', expected_version: 4 }]);
    const keys = [calls(call, 'updateMemberNames')[0]!, calls(call, 'updateMemberDetails')[0]!].map((c) => (c[c.length - 1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('only the details part changed: only the details endpoint is called, with the member version', async () => {
    const { host, call } = mountMember('manager', { name_en: 'Dana' } as Partial<Member>, { updateMemberDetails: () => member({ id: 'M1', version: 4 }) });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await click(id(dlg(host), 'edit-details-gender-other'));
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(calls(call, 'updateMemberDetails')[0]!.slice(1, 4)).toEqual(['b1', 'M1', { gender: 'other', birth_date: null, expected_version: 3 }]);
  });

  it('a nameless member keeps both names empty while the gender changes', async () => {
    const { host, call } = mountMember('manager', {} as Partial<Member>, { updateMemberDetails: () => member({ id: 'M1', version: 4 }) });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await click(id(dlg(host), 'edit-details-gender-male'));
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(calls(call, 'updateMemberDetails')).toHaveLength(1);
  });

  it('a birth date in the future is refused in the dialog and nothing is sent', async () => {
    const { host, call } = mountMember('manager', { name_en: 'Dana' } as Partial<Member>);
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-details-birth-date'), '2999-01-01');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(dlg(host).textContent).toContain('The birth date must be in the past.');
    expect(calls(call, 'updateMemberDetails')).toHaveLength(0);
  });

  it('an incomplete birth date in the edit dialog shows the invalid message and sends nothing', async () => {
    const { host, call } = mountMember('manager', { name_en: 'Dana', birth_date: '2000-06-15' } as Partial<Member>);
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeHalfDate(id(dlg(host), 'edit-details-birth-date'));
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(dlg(host).textContent).toContain('The birth date must be in the past.');
    expect(calls(call, 'updateMemberDetails')).toHaveLength(0);
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
  });

  it('the edit dialog keeps the names hint (an edit still needs one name)', async () => {
    const { host } = mountMember('manager', { ...PAIR } as Partial<Member>);
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    expect(dlg(host).textContent).toContain('Fill in a first and last name in at least one language.');
  });
});

describe('the names dialog on a staff row', () => {
  const row = (staff_id: string, display_name: string, roles: string[], over: Partial<StaffRow> = {}): StaffRow =>
    ({ staff_id, staff_number: 1, display_name, phone_e164: '+972501110000', state: 'active', roles, version: 3, ...over }) as StaffRow;

  it('staff row edit sends expected_version', async () => {
    const call = installApi({
      staffList: () => ({ staff: [row('s2', 'Dana Coach', ['trainer'], { version: 5, name_he: 'דנה כהן', first_name_he: 'דנה', last_name_he: 'כהן' }), row('s1', 'Mia Boss', ['manager'])] }),
      updateStaffNames: () => row('s2', 'Dana Coach', ['trainer'], { version: 6 }),
    });
    const host = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Providers me={en}>
          <StaffPage branchId="b1" role="vice_manager" ownStaffId="s1" />
        </Providers>
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).not.toBeNull());
    // The manager row outranks a vice manager: one pencil only, on the trainer row (the form moved into the staff card, S06).
    await click(must(host.querySelector('[data-staff="s2"] [data-testid="staff-row-head"]'), 'head'));
    expect(host.querySelectorAll('[data-testid="staff-edit"]')).toHaveLength(1);
    await click(id(host, 'staff-edit'));
    await flush();
    await typeInto(id(pan(host), 'edit-names-first-en'), 'Dana');
    await typeInto(id(pan(host), 'edit-names-last-en'), 'Coach');
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(calls(call, 'updateStaffNames')[0]!.slice(1, 4)).toEqual([
      'b1',
      's2',
      { first_name_he: 'דנה', last_name_he: 'כהן', first_name_en: 'Dana', last_name_en: 'Coach', expected_version: 5 },
    ]);
  });
});

describe('the staff edit form (D467)', () => {
  const srow = (over: Partial<StaffRow> = {}): StaffRow =>
    ({ staff_id: 's2', staff_number: 1, display_name: 'Dana Coach', phone_e164: '+972501110000', state: 'active', roles: ['trainer'], version: 5, name_he: 'דנה כהן', first_name_he: 'דנה', last_name_he: 'כהן', ...over }) as StaffRow;
  const open = async (handlers: Record<string, Handler>, over: Partial<StaffRow> = {}) => {
    const call = installApi({ staffList: () => ({ staff: [srow(over), srow({ staff_id: 's1', roles: ['manager'], display_name: 'Mia Boss' })] }), ...handlers });
    const host = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Providers me={en}>
          <StaffPage branchId="b1" role="vice_manager" ownStaffId="s1" />
        </Providers>
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).not.toBeNull());
    await click(must(host.querySelector('[data-staff="s2"] [data-testid="staff-row-head"]'), 'head'));
    await click(id(host, 'staff-edit'));
    await flush();
    return { host, call };
  };

  it('staff edit sends gender and birth date to the details endpoint', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) });
    await click(id(pan(host), 'edit-details-gender-female'));
    await typeInto(id(pan(host), 'edit-details-birth-date'), '1990-02-03');
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(calls(call, 'updateStaffNames')).toHaveLength(0);
    expect(calls(call, 'updateStaffDetails')[0]!.slice(1, 4)).toEqual(['b1', 's2', { gender: 'female', birth_date: '1990-02-03', expected_version: 5 }]);
  });

  it('an incomplete birth date in the staff edit form shows the invalid message and sends nothing', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { birth_date: '1990-02-03' });
    await typeHalfDate(id(pan(host), 'edit-details-birth-date'), '1990-02-03');
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(pan(host).textContent).toContain('The birth date must be in the past.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('names then details chain the staff row version', async () => {
    const { host, call } = await open({ updateStaffNames: () => srow({ version: 6 }), updateStaffDetails: () => srow({ version: 7 }) });
    await typeInto(id(pan(host), 'edit-names-first-en'), 'Dana');
    await typeInto(id(pan(host), 'edit-names-last-en'), 'Coach');
    await click(id(pan(host), 'edit-details-gender-male'));
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(calls(call, 'updateStaffNames')[0]![3]).toEqual({ first_name_he: 'דנה', last_name_he: 'כהן', first_name_en: 'Dana', last_name_en: 'Coach', expected_version: 5 });
    expect(calls(call, 'updateStaffDetails')[0]![3]).toEqual({ gender: 'male', birth_date: null, expected_version: 6 });
  });

  const startField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[data-testid="edit-details-started-on"]');
  const detailsBody = (call: ReturnType<typeof vi.fn>) => calls(call, 'updateStaffDetails')[0]![3] as Record<string, unknown>;

  it('shows the start date of the row, under the birth date', async () => {
    const { host } = await open({}, { started_on: '2023-05-01', birth_date: '1990-02-03' });
    expect(startField(host)!.value).toBe('2023-05-01');
    const all = [...pan(host).querySelectorAll('input')];
    expect(all.indexOf(startField(host)!)).toBeGreaterThan(all.indexOf(id(pan(host), 'edit-details-birth-date') as HTMLInputElement));
    expect(pan(host).textContent).toContain('Start date');
  });

  it('a member subject has no start date field', async () => {
    const { host } = mountMember('manager', { name_en: 'Dana' } as Partial<Member>);
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    expect(startField(host)).toBeNull();
    expect(dlg(host).textContent).not.toContain('Start date');
  });

  it('a changed start date is sent as started_on', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { started_on: '2023-05-01' });
    await typeInto(startField(host)!, '2024-01-02');
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(detailsBody(call)).toEqual({ gender: null, birth_date: null, expected_version: 5, started_on: '2024-01-02' });
  });

  it('an untouched start date sends no started_on key', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { started_on: '2023-05-01' });
    await click(id(pan(host), 'edit-details-gender-female'));
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(detailsBody(call)).not.toHaveProperty('started_on');
  });

  it('a row from an older server (no started_on) saves another change with no started_on key', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { started_on: null });
    expect(startField(host)!.value).toBe('');
    await click(id(pan(host), 'edit-details-gender-female'));
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(detailsBody(call)).toEqual({ gender: 'female', birth_date: null, expected_version: 5 });
  });

  it('emptying a start date that was set shows the missing message and sends nothing', async () => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { started_on: '2023-05-01' });
    await typeInto(startField(host)!, '');
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(pan(host).textContent).toContain('Fill in the start date.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it.each(['1979-12-31', '2999-01-01'])('a start date of %s shows the invalid message and sends nothing', async (bad) => {
    const { host, call } = await open({ updateStaffDetails: () => srow({ version: 6 }) }, { started_on: '2023-05-01' });
    await typeInto(startField(host)!, bad);
    await click(id(pan(host), 'staff-save'));
    await flush();
    expect(pan(host).textContent).toContain('The date must be between 1980 and one year from today.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  describe('after the row reloads (a VERSION_CONFLICT read)', () => {
    // The dialog stays open and the page passes the fresh row: rerender the same dialog with a new row and a higher version.
    const mountDialog = (first: StaffRow) => {
      const call = installApi({ updateStaffDetails: () => srow({ version: 8 }) });
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      const ui = (row: StaffRow) => (
        <QueryClientProvider client={client}>
          <Providers me={en}>
            <EditNamesDialog branchId="b1" role="vice_manager" subject={{ kind: 'staff', row }} onConflict={() => {}} onDone={() => {}} onClose={() => {}} />
          </Providers>
        </QueryClientProvider>
      );
      const client = new QueryClient();
      act(() => root.render(ui(first)));
      return {
        host,
        call,
        reload: (row: StaffRow) => act(() => root.render(ui(row))),
        done: () => {
          act(() => root.unmount());
          host.remove();
        },
      };
    };

    it('after the row reloads with another start date, an untouched start date is not sent', async () => {
      const m = mountDialog(srow({ started_on: '2015-06-07' }));
      await flush();
      m.reload(srow({ started_on: '2016-01-01', version: 6 }));
      await flush();
      await click(id(dlg(m.host), 'edit-details-gender-female'));
      await click(id(dlg(m.host), 'edit-names-confirm'));
      await flush();
      expect(detailsBody(m.call)).not.toHaveProperty('started_on');
      m.done();
    });

    it('after the row reloads with a start date, an untouched empty field is not an error', async () => {
      const m = mountDialog(srow({ started_on: null }));
      await flush();
      m.reload(srow({ started_on: '2016-01-01', version: 6 }));
      await flush();
      await click(id(dlg(m.host), 'edit-details-gender-female'));
      await click(id(dlg(m.host), 'edit-names-confirm'));
      await flush();
      expect(dlg(m.host).textContent).not.toContain('Fill in the start date.');
      expect(detailsBody(m.call)).not.toHaveProperty('started_on');
      m.done();
    });

    it('a start date the manager changed is still sent after the row reloads', async () => {
      const m = mountDialog(srow({ started_on: '2015-06-07' }));
      await flush();
      await typeInto(startField(m.host), '2014-01-02');
      m.reload(srow({ started_on: '2016-01-01', version: 6 }));
      await flush();
      await click(id(dlg(m.host), 'edit-names-confirm'));
      await flush();
      expect(detailsBody(m.call)).toMatchObject({ started_on: '2014-01-02', expected_version: 6 });
      m.done();
    });
  });

});
