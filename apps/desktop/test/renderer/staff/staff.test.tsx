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
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { buttonByText, cleanup, expectNotStarred, expectStarred, labelText, click, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
/** A row's controls sit in its open section (S05, D511): the head opens it, one row at a time. */
const openRow = (host: ParentNode, id: string) => click(tag(rowOf(host, id), 'staff-row-head'));
/** Edit mode (S06): the roles pencil, the access switch and the sign-out show there only, so a row with a pencil is opened and edited. */
const editRow = async (host: ParentNode, id: string) => {
  await openRow(host, id);
  const pencil = rowOf(host, id).querySelector('[data-testid="staff-edit"]');
  if (pencil) await click(pencil);
};
const readyOpen = async (host: HTMLElement, id = 's2') => {
  await ready(host);
  await editRow(host, id);
};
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
    const dana = rowOf(host, 's2');
    expect(dana.textContent).toContain('#12');
    expect(dana.textContent).toContain('Receptionist · Trainer');
    expect(dana.textContent).not.toContain('(you)');
    expect(dana.textContent).not.toContain('Not signed in yet');
    expect(rowOf(host, 's3').textContent).not.toContain('Not signed in yet');
    expect(host.querySelectorAll('[data-testid="staff-add"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="staff-remove"]')).toBeNull();
    await editRow(host, 's1');
    expect(own.querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(own.querySelector('.st-actions')).toBeNull();
    // The own row has no roles pencil, access switch or sign-out in edit mode (S06).
    expect(own.querySelector('[data-testid="staff-roles"]')).toBeNull();
    await editRow(host, 's2');
    expect(tag(dana, 'staff-access')).not.toBeNull();
    await editRow(host, 's3');
    expect(tag(rowOf(host, 's3'), 'staff-access')).not.toBeNull();
  });

  it('a closed row shows no controls; its head opens them and sets aria-expanded; a second row closes the first', async () => {
    const { host } = mount('manager');
    await ready(host);
    const ids = ['staff-roles', 'staff-access'];
    for (const id of ids) expect(host.querySelector(`[data-testid="${id}"]`)).toBeNull();
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
    const head = tag(rowOf(host, 's2'), 'staff-row-head');
    expect(head.tagName).toBe('BUTTON');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    await click(head);
    const open = tag(rowOf(host, 's2'), 'staff-row-open');
    expect(open.id).not.toBe('');
    expect(tag(open, 'staff-panel-head').getAttribute('aria-expanded')).toBe('true');
    // Read view: none of the three controls (S06); edit mode brings them (see the edit-mode tests).
    for (const id of ids) expect(open.querySelector(`[data-testid="${id}"]`)).toBeNull();
    await click(tag(open, 'staff-edit'));
    expect(tag(open, 'staff-roles').getAttribute('aria-label')).toBe('Change roles');
    expect(open.querySelector('[data-testid="staff-names"]')).toBeNull();
    await openRow(host, 's3');
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-row-open"]')).toBeNull();
    expect(tag(rowOf(host, 's2'), 'staff-row-head').getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelectorAll('[data-testid="staff-row-open"]')).toHaveLength(1);
    expect(rowOf(host, 's3').querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
    await click(tag(rowOf(host, 's3'), 'staff-panel-head'));
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
  });

  it('a row of a person who outranks the viewer still has a head button and opens', async () => {
    const { host } = mount('vice_manager');
    await ready(host);
    expect(rowOf(host, 's1').querySelector('button[data-testid="staff-row-head"]')).not.toBeNull();
    await openRow(host, 's1');
    expect(rowOf(host, 's1').querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
  });

  it('the role line ends with the tenure for a start date, and has none without a date or with a future one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-25T08:00:00Z'));
    const lists = [
      [
        row('s1', 1, 'Mia Boss', ['manager'], { started_on: '2024-06-25' }),
        row('s2', 12, 'Dana Coach', ['trainer', 'receptionist'], { started_on: '2026-11-01' }),
        row('s3', 13, 'Noa Soon', ['consultant'], { started_on: '2027-01-01' }),
        row('s4', 14, 'Ron None', ['trainer']),
      ],
    ];
    const { host } = mount('manager', {}, lists);
    await ready(host);
    const meta = (id: string) => rowOf(host, id).querySelector('.st-meta')!.textContent!;
    expect(meta('s1')).toBe('Branch manager · Tenure: 2 years, 5 months');
    expect(meta('s2')).toBe('Receptionist · Trainer · Tenure: less than a month');
    expect(meta('s3')).toBe('Consultant');
    expect(meta('s4')).toBe('Trainer');
  });

  it('shows the staff photo, or the initials without one, and keeps it unless the picture is hidden (D432)', async () => {
    clearImageCache();
    const image = vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' }));
    (window as unknown as { desktop: unknown }).desktop = { media: { image } };
    const ref = (id: string) => ({ media_id: id, url: `https://s/${id}`, expires_at: '2026-11-25T12:15:00.000Z', content_type: 'image/jpeg', byte_size: 10 });
    const lists = [
      [
        row('s1', 1, 'Mia Boss', ['manager'], { photo: ref('p1') }),
        row('s2', 12, 'Dana Coach', ['trainer'], { photo: ref('p2'), photo_hidden: true }),
        row('s3', 13, 'Noa Invited', ['consultant'], { photo: null }),
      ],
    ];
    const { host } = mount('manager', {}, lists);
    await ready(host);
    await vi.waitFor(() => expect(rowOf(host, 's1').querySelector('img')).not.toBeNull());
    await vi.waitFor(() => expect(rowOf(host, 's2').querySelector('img')).not.toBeNull());
    expect(image).toHaveBeenCalledWith('https://s/p1', true);
    expect(image).toHaveBeenCalledWith('https://s/p2', false);
    expect(rowOf(host, 's3').querySelector('img')).toBeNull();
    expect(rowOf(host, 's3').querySelector('.avatar')!.textContent).toBe('NI');
  });

  it('pictures whose links stay bad read the list again once, not once each and not in a loop', async () => {
    clearImageCache();
    const image = vi.fn(async () => ({ ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } }));
    (window as unknown as { desktop: unknown }).desktop = { media: { image } };
    let n = 0;
    // Every read signs new links, as the server does, so the image layer cannot tell a repeat by the address.
    const fresh = () => {
      n += 1;
      const ref = (id: string) => ({ media_id: `${id}-${n}`, url: `https://s/${id}-${n}`, expires_at: '2026-11-25T12:15:00.000Z', content_type: 'image/jpeg', byte_size: 10 });
      return { staff: [row('s1', 1, 'Mia Boss', ['manager'], { photo: ref('p1') }), row('s2', 12, 'Dana Coach', ['trainer'], { photo: ref('p2') })] };
    };
    const { host, call } = mount('manager', { staffList: fresh });
    await ready(host);
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    await vi.waitFor(() => expect(image).toHaveBeenCalledWith('https://s/p2-2', true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(calls(call, 'staffList')).toHaveLength(2);
    expect(rowOf(host, 's1').querySelector('.avatar')!.textContent).toBe('MB');
  });

  it('the closed head names no section; the open panel head names the body it shows', async () => {
    const { host } = mount('manager');
    await ready(host);
    expect(tag(rowOf(host, 's2'), 'staff-row-head').hasAttribute('aria-controls')).toBe(false);
    await openRow(host, 's2');
    const id = tag(rowOf(host, 's2'), 'staff-panel-head').getAttribute('aria-controls');
    expect(id).not.toBeNull();
    expect(tag(rowOf(host, 's2'), 'staff-row-open').querySelector(`#${CSS.escape(id!)}`)).not.toBeNull();
  });

  it("the row's head does not share the page header's class", async () => {
    const { host } = mount('manager');
    await ready(host);
    expect(host.querySelectorAll('.st-head')).toHaveLength(1);
    expect(host.querySelector('.st-row .st-head')).toBeNull();
    expect(tag(rowOf(host, 's2'), 'staff-row-head').classList.contains('st-row-head')).toBe(true);
  });

  it('an open row that leaves the list after a reload leaves no open section, and another row opens on its own', async () => {
    const { host } = mount('manager', { setStaffAccess: () => row('s2', 12, 'Dana Coach', ['trainer'], { version: 4 }) }, [ROWS(), [ROWS()[0]!, ROWS()[2]!]]);
    await ready(host);
    await editRow(host, 's2');
    expect(host.querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
    await click(tag(rowOf(host, 's2'), 'staff-access'));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    await press(dialog(host), 'Turn off');
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).toBeNull());
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
    await openRow(host, 's3');
    expect(rowOf(host, 's3').querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="staff-row-open"]')).toHaveLength(1);
  });

  it('a person who left the list while open comes back closed', async () => {
    const { host, call } = mount(
      'manager',
      { setStaffAccess: () => row('s2', 12, 'Dana Coach', ['trainer'], { version: 4 }), createStaff: () => row('s2', 12, 'Dana Coach', ['trainer'], { version: 5 }) },
      [ROWS(), [ROWS()[0]!, ROWS()[2]!], ROWS()],
    );
    await ready(host);
    await editRow(host, 's2');
    await click(tag(rowOf(host, 's2'), 'staff-access'));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    await press(dialog(host), 'Turn off');
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).toBeNull());
    // Added again from the Add window: no row was opened in between.
    const w = await openAdd(host);
    await typeText(field(w, 'Phone'), '050-123 4567');
    await typeText(field(w, 'Start date'), '2024-03-05');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
  });

  it('a staff row shows an icon for each of its roles', async () => {
    const { host } = mount('manager');
    await ready(host);
    const words = rowOf(host, 's2').querySelectorAll('.st-meta [data-role-word]');
    expect(words).toHaveLength(2);
    expect([...words].every((w) => w.querySelector('svg') !== null)).toBe(true);
  });

  it('a row with phone_verified false shows Not verified on the row and by the phone field, and no "not signed in yet"', async () => {
    const list = [ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer', 'receptionist'], { phone_verified: false }), row('s3', 13, 'Noa Invited', ['consultant'], { state: 'invited', phone_verified: true })];
    const { host } = mount('manager', {}, [list]);
    await ready(host);
    expect(rowOf(host, 's2').textContent).toContain('Not verified');
    expect(rowOf(host, 's1').textContent).not.toContain('Not verified');
    expect(rowOf(host, 's3').textContent).not.toContain('Not verified');
    await openRow(host, 's2');
    expect(tag(rowOf(host, 's2'), 'staff-field-phone').textContent).toContain('Not verified');
    expect(host.textContent).not.toContain('Not signed in yet');
    expect(host.querySelector('.st-invited')).toBeNull();
  });

  it('a row with details_hidden draws no email, address or birth date field', async () => {
    const full = { email: 'dana@example.test', birth_date: '1990-03-07', home_address: null, gender: 'female', started_on: '2024-06-25' } as const;
    const list = [ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { ...full, details_hidden: true as const }), row('s3', 13, 'Noa Invited', ['consultant'], { ...full })];
    const { host } = mount('manager', {}, [list]);
    await ready(host);
    await openRow(host, 's2');
    const hidden = rowOf(host, 's2');
    for (const k of ['email', 'address', 'birth']) expect(hidden.querySelector(`[data-testid="staff-field-${k}"]`), k).toBeNull();
    for (const k of ['phone', 'name-he', 'name-en', 'gender', 'started', 'roles', 'branches']) expect(hidden.querySelector(`[data-testid="staff-field-${k}"]`), k).not.toBeNull();
    expect(hidden.textContent).not.toContain('dana@example.test');
    await click(tag(hidden, 'staff-edit'));
    for (const k of ['email', 'address', 'birth']) expect(rowOf(host, 's2').querySelector(`[data-testid="staff-field-${k}"]`), k).toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-email"]')).toBeNull();
    await openRow(host, 's3');
    expect(rowOf(host, 's3').querySelector('[data-testid="staff-field-email"]')).not.toBeNull();
  });

  it('shows no access switch without the staff.access permission', async () => {
    const { host } = mount('manager', {}, [ROWS()], en, false);
    await readyOpen(host);
    expect(host.querySelectorAll('[data-testid="staff-access"]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-testid="staff-roles"]').length).toBeGreaterThan(0);
  });

  it('an off row is greyed with the Inactive tag and a switch that is off; an on row has neither', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off' }), row('s3', 13, 'Noa On', ['consultant'], { access: 'on' })]];
    const { host } = mount('manager', {}, lists);
    await ready(host);
    const off = rowOf(host, 's2');
    await editRow(host, 's2');
    expect(off.classList.contains('st-off')).toBe(true);
    expect(tag(off, 'staff-off-tag').textContent).toBe('Inactive');
    expect(tag(off, 'staff-access').getAttribute('role')).toBe('switch');
    expect(tag(off, 'staff-access').getAttribute('aria-checked')).toBe('false');
    const on = rowOf(host, 's3');
    await editRow(host, 's3');
    expect(on.classList.contains('st-off')).toBe(false);
    expect(on.querySelector('[data-testid="staff-off-tag"]')).toBeNull();
    expect(tag(on, 'staff-access').getAttribute('aria-checked')).toBe('true');
  });

  it('a vice manager gets no Change roles or Remove on a row holding manager', async () => {
    const { host } = mount('vice_manager');
    await readyOpen(host);
    const boss = rowOf(host, 's1');
    expect(boss.querySelector('[data-testid="staff-roles"]')).toBeNull();
    expect(boss.querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-roles"]')).not.toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-roles"]')!.getAttribute('aria-label')).toBe('Change roles');
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-access"]')).not.toBeNull();
  });

  it('a branch manager sees Change roles but no Remove on another row holding manager', async () => {
    const lists = [[...ROWS(), row('s4', 14, 'Ron Peer', ['manager', 'trainer'])]];
    const { host } = mount('manager', {}, lists);
    await readyOpen(host, 's4');
    const peer = rowOf(host, 's4');
    expect(peer.querySelector('[data-testid="staff-roles"]')).not.toBeNull();
    expect(peer.querySelector('[data-testid="staff-access"]')).toBeNull();
    await editRow(host, 's2');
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
  await typeText(field(w, 'First name in English'), '  New ');
  await typeText(field(w, 'Last name in English'), ' Person ');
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
    for (const label of ['First name in English', 'Last name in English', 'First name in Hebrew', 'Last name in Hebrew']) expectNotStarred(field(w, label));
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
      { first_name_en: 'New', last_name_en: 'Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['consultant', 'trainer'] },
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

  it('a first name alone in the add form shows the last-name error and sends nothing', async () => {
    const { host, call } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    await typeText(field(w, 'First name in Hebrew'), 'אדם');
    await typeText(field(w, 'Phone'), '050-123 4567');
    await typeText(field(w, 'Start date'), '2024-03-05');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    expect(field(w, 'Last name in Hebrew').closest('.field')!.textContent).toContain('Enter a last name.');
    expect(buttonByText(w, 'Confirm')).toBeNull();
    expect(calls(call, 'createStaff')).toHaveLength(0);
  });

  it('the add form has no names hint (names are optional)', async () => {
    const { host } = mount('manager');
    await ready(host);
    const w = await openAdd(host);
    expect(w.textContent).not.toContain('Fill in at least one of the two.');
    expect(w.textContent).not.toContain('Fill in a first and last name in at least one language.');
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

  it('add sends the four parts', async () => {
    const { host, call } = mount('manager', { createStaff: () => row('n', 20, 'New Person', ['trainer']) });
    await ready(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await typeText(field(w, 'First name in Hebrew'), ' אדם ');
    await typeText(field(w, 'Last name in Hebrew'), ' חדש ');
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(1));
    expect(calls(call, 'createStaff')[0]![2]).toEqual({ first_name_he: 'אדם', last_name_he: 'חדש', first_name_en: 'New', last_name_en: 'Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'] });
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
    expect(field(w, 'First name in English').value).toBe('  New ');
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
    expect(field(w, 'First name in English').value).toBe('  New ');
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
  await editRow(host, id);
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
    await readyOpen(host);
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
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    expect(dialog(host).textContent).toContain("Turn off Dana Coach's access?");
    expect(dialog(host).textContent).not.toContain('Future appointments that stay booked');
  });

  it('Cancel sends nothing and the switch stays on', async () => {
    const { host, call } = mount('manager', { staffFutureAppointments: () => ({ count: 0 }) });
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host)).toBeTruthy());
    await press(dialog(host), 'Cancel');
    expect(calls(call, 'setStaffAccess')).toHaveLength(0);
    expect(sw(host).getAttribute('aria-checked')).toBe('true');
  });

  it('turning on sends on at once, with no count and no dialog', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount('manager', { setStaffAccess: () => row('s2', 12, 'Dana Coach', ['trainer'], { version: 8 }) }, lists);
    await readyOpen(host);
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
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect((sw(host) as HTMLButtonElement).disabled).toBe(true));
    await act(async () => release(row('s2', 12, 'Dana Coach', ['trainer'], { version: 4 })));
  });

  it('VERSION_CONFLICT reloads the list and shows the conflict text', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off' })]];
    const { host, call } = mount('manager', { setStaffAccess: () => problem('VERSION_CONFLICT') }, lists);
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(host.textContent).toContain('This was updated in the meantime'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
  });

  it('a server refusal when turning off shows its text in the window', async () => {
    const { host } = mount('manager', { staffFutureAppointments: () => ({ count: 1 }), setStaffAccess: () => problem('ROLE_GRANT_FORBIDDEN', 403) });
    await readyOpen(host);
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
    await readyOpen(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    const m = dialog(host);
    expect(m.textContent).toContain('5 sessions are frozen');
    expect(m.textContent).not.toContain('Confirm to move it to staff.');
    expect(calls(call, 'createStaff')).toHaveLength(1);
    expect(calls(call, 'createStaff')[0]![2]).not.toHaveProperty('move_client');
    await press(m, 'Move to staff');
    await vi.waitFor(() => expect(calls(call, 'createStaff')).toHaveLength(2));
    expect(calls(call, 'createStaff')[1]![2]).toEqual({ first_name_en: 'New', last_name_en: 'Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'], move_client: true });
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
    await readyOpen(host);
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
    expect(calls(call, 'createStaff')[2]![2]).toEqual({ first_name_en: 'New', last_name_en: 'Person', phone_e164: '+972501234567', started_on: '2024-03-05', roles: ['trainer'], move_client: true });
    expect(idemKey(calls(call, 'createStaff')[2]!)).toBe(idemKey(calls(call, 'createStaff')[1]!));
    await vi.waitFor(() => expect(host.textContent).toContain('Staff member added'));
  });

  it('cancelling the move confirmation leaves the form as typed and sends nothing more', async () => {
    const { host, call } = mount('manager', { createStaff: unlessMoved(() => row('n', 20, 'New Person', ['trainer'])) });
    await readyOpen(host);
    const w = await openAdd(host);
    await fillAdd(w);
    await click(chip(w, 'trainer'));
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Cancel');
    const back = dialog(host);
    expect(back.textContent).not.toContain(moveTitle);
    expect(field(back, 'First name in English').value).toBe('  New ');
    expect(field(back, 'Phone').value).toBe('050-123-4567');
    expect(chip(back, 'trainer').getAttribute('aria-pressed')).toBe('true');
    expect(calls(call, 'createStaff')).toHaveLength(1);
  });

  it('adding a first role to a person whose phone is a client sends move_client after the same confirmation', async () => {
    const { host, call } = mount('manager', { changeStaffRoles: unlessMoved(() => row('s2', 12, 'Dana Coach', ['trainer', 'consultant'], { version: 4 }), 2) });
    await readyOpen(host);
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
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    expect(dialog(host).textContent).toContain('5 sessions are frozen');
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
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    expect(dialog(host).textContent).toContain('1 session is frozen');
    expect(dialog(host).textContent).not.toContain('1 workouts');
  });

  it('cancelling the access move confirmation sends nothing and the switch stays off', async () => {
    const lists = [[ROWS()[0]!, row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', version: 7 })]];
    const { host, call } = mount('manager', { setStaffAccess: () => needsMove }, lists);
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(dialog(host).textContent).toContain(moveTitle));
    await press(dialog(host), 'Cancel');
    expect(host.querySelector('dialog[open]:not(.feedback)')).toBeNull();
    expect(calls(call, 'setStaffAccess')).toHaveLength(1);
    expect(sw(host).getAttribute('aria-checked')).toBe('false');
  });

  it('a staff create answered CLIENT_LINKED_TO_PARTNER shows its text, no move question, and returns to the add form (D501)', async () => {
    const { host, call } = mount('manager', { createStaff: () => problem('CLIENT_LINKED_TO_PARTNER') });
    await readyOpen(host);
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
    await readyOpen(host);
    await click(sw(host));
    await vi.waitFor(() => expect(host.textContent).toContain('Remove the link before moving the number to staff.'));
    expect(host.textContent).not.toContain(moveTitle);
    expect(calls(call, 'setStaffAccess')).toHaveLength(1);
  });
});

describe('the open card, read view (S06, D512)', () => {
  const FIELDS = ['access', 'roles', 'phone', 'name-he', 'name-en', 'gender', 'birth', 'started', 'address', 'email', 'branches'];
  const ref = (id: string) => ({ media_id: id, url: `https://s/${id}`, small_url: `https://s/${id}-small`, expires_at: '2026-11-25T12:15:00.000Z', content_type: 'image/jpeg', byte_size: 10 });
  const FULL = (over: Partial<StaffRow> = {}): StaffRow =>
    row('s2', 12, 'Dana Coach', ['trainer', 'receptionist'], {
      name_he: 'דנה מאמנת',
      name_en: 'Dana Coach',
      gender: 'female',
      birth_date: '1990-03-07',
      started_on: '2024-06-25',
      email: 'dana@example.test',
      home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב', city_en: 'Tel Aviv', street: 'Dizengoff', house_number: '12' },
      access: 'on',
      branches: [
        { id: 'b1', name_he: 'לנדמרק', name_en: 'Landmark' },
        { id: 'b2', name_he: 'רמת גן', name_en: null },
      ],
      ...over,
    });
  const openCard = async (rows: StaffRow[], role = 'manager', me: Parameters<typeof wrap>[1] = en) => {
    const m = mount(role, {}, [rows], me);
    await ready(m.host);
    await openRow(m.host, 's2');
    return { ...m, panel: tag(rowOf(m.host, 's2'), 'staff-row-open') };
  };
  const value = (panel: HTMLElement, key: string) => must(tag(panel, `staff-field-${key}`).querySelector('dd'), `value ${key}`).textContent;

  it('opening a row replaces its small head by the panel heading, and the heading closes the card', async () => {
    const { host, panel } = await openCard([FULL()]);
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-row-head"]')).toBeNull();
    const head = tag(panel, 'staff-panel-head');
    expect(head.tagName).toBe('BUTTON');
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(head.textContent).toContain('#12');
    expect(head.textContent).toContain('Dana Coach');
    expect(head.textContent).toContain('Receptionist · Trainer');
    expect(head.textContent).not.toContain('050');
    await click(head);
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
    expect(tag(rowOf(host, 's2'), 'staff-row-head').getAttribute('aria-expanded')).toBe('false');
  });

  it('the eleven read-only fields appear in order with a label over each value', async () => {
    const { panel } = await openCard([FULL()]);
    expect([...panel.querySelectorAll('[data-testid^="staff-field-"]')].map((e) => e.getAttribute('data-testid'))).toEqual(FIELDS.map((k) => `staff-field-${k}`));
    const label = (k: string) => tag(panel, `staff-field-${k}`).querySelector('dt')!.textContent;
    expect(FIELDS.map(label)).toEqual([
      'Access to this branch',
      'Roles',
      'Phone',
      'Full name in Hebrew',
      'Full name in English',
      'Gender',
      'Birth date',
      'Start date',
      'Home address',
      'Email',
      'Branches',
    ]);
    expect(value(panel, 'access')).toBe('Active');
    expect(value(panel, 'roles')).toContain('Receptionist · Trainer');
    expect(value(panel, 'phone')).toContain('050');
    expect(value(panel, 'name-he')).toBe('דנה מאמנת');
    expect(value(panel, 'name-en')).toBe('Dana Coach');
    expect(value(panel, 'gender')).toBe('Female');
    expect(value(panel, 'birth')).toContain('March');
    expect(value(panel, 'birth')).toContain('1990');
    expect(value(panel, 'started')).toContain('June');
    expect(value(panel, 'address')).toBe('Dizengoff 12, Tel Aviv');
    expect(value(panel, 'email')).toBe('dana@example.test');
    expect(value(panel, 'branches')).toBe('Landmark, רמת גן');
  });

  it('an inactive person reads the inactive value, and every empty field shows a dash', async () => {
    const { panel } = await openCard([row('s2', 12, 'Dana Coach', ['trainer'], { access: 'off', phone_e164: null })]);
    expect(value(panel, 'access')).toBe('Inactive');
    for (const k of ['phone', 'name-he', 'name-en', 'gender', 'birth', 'started', 'address', 'email', 'branches']) expect(value(panel, k), k).toBe('—');
  });

  it('Hebrew mode shows the Hebrew city and branch names, and the address line skips missing parts', async () => {
    const he = { language: 'he', form_of_address: null };
    const rows = [FULL({ home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב', city_en: 'Tel Aviv', street: null, house_number: null } })];
    const { panel } = await openCard(rows, 'manager', he);
    expect(value(panel, 'address')).toBe('תל אביב');
    expect(value(panel, 'branches')).toBe('לנדמרק, רמת גן');
  });

  it('the phone and the email are plain text outside any button, left to right', async () => {
    const { panel } = await openCard([FULL()]);
    for (const k of ['phone', 'email']) {
      const dd = must(tag(panel, `staff-field-${k}`).querySelector('dd'), k);
      expect(dd.closest('button'), k).toBeNull();
      expect(dd.querySelector('bdi[dir="ltr"]'), k).not.toBeNull();
    }
    expect(tag(panel, 'staff-panel-head').contains(tag(panel, 'staff-field-phone'))).toBe(false);
  });

  it('a person who outranks the viewer opens read-only: the fields show and there is no pencil', async () => {
    const { host } = mount('vice_manager');
    await ready(host);
    await openRow(host, 's1');
    const panel = tag(rowOf(host, 's1'), 'staff-row-open');
    expect(tag(panel, 'staff-field-roles')).toBeTruthy();
    expect(panel.querySelector('[data-testid="staff-edit"]')).toBeNull();
  });

  it("the pencil's name is Edit details; it sits beside the heading, not inside the heading button", async () => {
    const { panel } = await openCard([FULL()]);
    const pencil = tag(panel, 'staff-edit');
    expect(pencil.getAttribute('aria-label')).toBe('Edit details');
    expect(pencil.closest('button[data-testid="staff-panel-head"]')).toBeNull();
    expect(tag(panel, 'staff-panel-head').contains(pencil)).toBe(false);
  });

  it('the large photo asks for the full picture and keeps it; no picture shows the initials at 96 px', async () => {
    clearImageCache();
    const image = vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' }));
    (window as unknown as { desktop: unknown }).desktop = { media: { image } };
    const { host, panel } = await openCard([FULL({ photo: ref('p2') }), row('s3', 13, 'Noa Invited', ['consultant'], { photo: null })]);
    await vi.waitFor(() => expect(tag(panel, 'staff-panel-photo').querySelector('img')).not.toBeNull());
    expect(image).toHaveBeenCalledWith('https://s/p2', true);
    await openRow(host, 's3');
    const photo = tag(rowOf(host, 's3'), 'staff-panel-photo');
    expect(photo.querySelector('img')).toBeNull();
    expect(photo.querySelector('.avatar')!.textContent).toBe('NI');
  });

  it('a hidden picture is not kept on the PC', async () => {
    clearImageCache();
    const image = vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' }));
    (window as unknown as { desktop: unknown }).desktop = { media: { image } };
    const { panel } = await openCard([FULL({ photo: ref('p9'), photo_hidden: true })]);
    await vi.waitFor(() => expect(tag(panel, 'staff-panel-photo').querySelector('img')).not.toBeNull());
    expect(image).toHaveBeenCalledWith('https://s/p9', false);
  });

  it('a failing large-photo link reads the list once, not in a loop', async () => {
    clearImageCache();
    const image = vi.fn(async () => ({ ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } }));
    (window as unknown as { desktop: unknown }).desktop = { media: { image } };
    let n = 0;
    const fresh = () => {
      n += 1;
      return { staff: [row('s1', 1, 'Mia Boss', ['manager']), FULL({ photo: ref(`p2-${n}`) })] };
    };
    const { host, call } = mount('manager', { staffList: fresh });
    await ready(host);
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    await openRow(host, 's2');
    expect(tag(rowOf(host, 's2'), 'staff-panel-photo')).toBeTruthy();
    await vi.waitFor(() => expect(image).toHaveBeenCalledWith('https://s/p2-2', true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(calls(call, 'staffList')).toHaveLength(2);
  });
});
