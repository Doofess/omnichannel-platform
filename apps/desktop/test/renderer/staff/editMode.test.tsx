// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRow } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { StaffPage } from '../../../src/renderer/staff/StaffPage';
import { en, must } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, labelText, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';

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
const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Providers me={en as never}>{ui}</Providers>
  </QueryClientProvider>
);
/** `lists` is what each successive GET staff answers; the last one repeats. */
function mount(role: string, handlers: Record<string, Handler> = {}, lists: StaffRow[][] = [ROWS()], mayAccess = true, maySignOut = true) {
  let n = 0;
  const call = installApi({ staffList: () => ({ staff: lists[Math.min(n++, lists.length - 1)] }), ...handlers });
  const host = render(wrap(<StaffPage branchId="b1" role={role as never} ownStaffId="s1" mayAccess={mayAccess} maySignOut={maySignOut} />));
  return { host, call };
}
const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const tag = (scope: ParentNode, id: string) => must(scope.querySelector<HTMLElement>(`[data-testid="${id}"]`), id);
const input = (scope: ParentNode, id: string) => tag(scope, id) as HTMLInputElement;
const rowOf = (host: ParentNode, id: string) => must(host.querySelector<HTMLElement>(`[data-staff="${id}"]`), `row ${id}`);
const dialog = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'window');
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const chip = (scope: ParentNode, role: string) => must(scope.querySelector<HTMLButtonElement>(`[data-role="${role}"]`), `chip ${role}`);
const field = (scope: ParentNode, label: string): HTMLInputElement | HTMLTextAreaElement => {
  const l = [...scope.querySelectorAll('label')].find((x) => labelText(x) === label);
  return must(l ? scope.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(l.htmlFor)}`) : null, `field ${label}`);
};
async function typeArea(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  if (el instanceof HTMLInputElement) return typeInto(el, value);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const idemKey = (c: unknown[]) => (c[c.length - 1] as { idempotencyKey: string }).idempotencyKey;
const ready = (host: ParentNode) => vi.waitFor(() => expect(host.querySelectorAll('[data-staff]').length).toBeGreaterThan(0));
const openRow = (host: ParentNode, id: string) => click(tag(rowOf(host, id), 'staff-row-head'));

const NAME_HE = 'דנה מאמנת';
const EDITED = (over: Partial<StaffRow> = {}): StaffRow =>
  row('s2', 12, 'Dana Coach', ['trainer', 'receptionist'], {
    name_he: NAME_HE,
    name_en: 'Dana Coach',
    gender: 'female',
    birth_date: '1990-03-07',
    started_on: '2024-06-25',
    email: 'dana@example.test',
    home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב', city_en: 'Tel Aviv', street: 'Dizengoff', house_number: '12' },
    access: 'on',
    branches: [{ id: 'b1', name_he: 'לנדמרק', name_en: 'Landmark' }],
    ...over,
  });
const LIST = (over: Partial<StaffRow> = {}): StaffRow[] => [ROWS()[0]!, EDITED(over), ROWS()[2]!];
const saved = (over: Partial<StaffRow> = {}) => () => EDITED(over);
const panelOf = (host: ParentNode, id = 's2') => tag(rowOf(host, id), 'staff-row-open');
const key = (k: string) =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
/** Opens Dana's card and presses the pencil. */
async function editing(handlers: Record<string, Handler> = {}, lists: StaffRow[][] = [LIST()], role = 'manager', mayAccess = true, maySignOut = true) {
  const m = mount(role, handlers, lists, mayAccess, maySignOut);
  await ready(m.host);
  await openRow(m.host, 's2');
  await click(tag(panelOf(m.host), 'staff-edit'));
  return { ...m, panel: () => panelOf(m.host) };
}
const save = (panel: HTMLElement) => tag(panel, 'staff-save') as HTMLButtonElement;
const detailsBody = (call: ReturnType<typeof vi.fn>, n = 0) => calls(call, 'updateStaffDetails')[n]![3] as Record<string, unknown>;
const typeEn = (panel: HTMLElement, v: string) => typeInto(input(panel, 'edit-names-en'), v);

/** The list is read again the way a window focus does it (TanStack Query refetches a stale query on `visibilitychange`). */
const readAgain = async (call: ReturnType<typeof vi.fn>, reads: number) => {
  await act(async () => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(reads));
  // The answer reaches the page a tick after the call.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
};
const ELSEWHERE = { country: 'IL', city_code: 5000, city_he: 'תל אביב', city_en: 'Tel Aviv', street: 'Allenby', house_number: '12' } as const;

describe('the open card, edit mode (S06, D512)', () => {
  it('Save is disabled until a typed value differs from the row, and Cancel sits beside it', async () => {
    const { panel } = await editing();
    expect(save(panel()).disabled).toBe(true);
    expect(save(panel()).textContent).toBe('Save');
    expect(tag(panel(), 'staff-cancel').textContent).toBe('Cancel');
    await typeEn(panel(), 'Dana C');
    expect(save(panel()).disabled).toBe(false);
    await typeEn(panel(), 'Dana Coach');
    expect(save(panel()).disabled).toBe(true);
  });

  it('the fields turn into inputs under their labels; phone and branches stay text', async () => {
    const { panel } = await editing();
    for (const [k, id] of [
      ['name-he', 'edit-names-he'],
      ['name-en', 'edit-names-en'],
      ['birth', 'edit-details-birth-date'],
      ['started', 'edit-details-started-on'],
      ['email', 'staff-email'],
    ] as const) {
      expect(tag(tag(panel(), `staff-field-${k}`), id), k).toBeTruthy();
    }
    expect(tag(tag(panel(), 'staff-field-gender'), 'edit-details-gender-female').getAttribute('aria-pressed')).toBe('true');
    expect(tag(tag(panel(), 'staff-field-address'), 'staff-address-street')).toBeTruthy();
    for (const k of ['phone', 'branches']) expect(tag(panel(), `staff-field-${k}`).querySelector('input'), k).toBeNull();
    expect(input(panel(), 'edit-names-he').value).toBe(NAME_HE);
    expect(input(panel(), 'staff-email').value).toBe('dana@example.test');
  });

  it('Save sends names, then details with the version the names call answered and the :details key', async () => {
    const { panel, call } = await editing({ updateStaffNames: saved({ version: 4 }), updateStaffDetails: saved({ version: 5 }) });
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'edit-details-gender-male'));
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    const names = calls(call, 'updateStaffNames')[0]!;
    expect(names.slice(1, 4)).toEqual(['b1', 's2', { name_he: NAME_HE, name_en: 'Dana C', expected_version: 3 }]);
    const details = calls(call, 'updateStaffDetails')[0]!;
    expect(details[3]).toEqual({ gender: 'male', birth_date: '1990-03-07', expected_version: 4 });
    expect(idemKey(details)).toBe(`${idemKey(names)}:details`);
  });

  it('the address goes in the details body only when changed, and then without the email key', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved({ version: 4 }) });
    await typeInto(input(panel(), 'staff-address-street'), 'Ben Yehuda');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toEqual({
      gender: 'female',
      birth_date: '1990-03-07',
      expected_version: 3,
      home_address: { city_code: 5000, street: 'Ben Yehuda', house_number: '12' },
    });
  });

  it('a changed email is sent trimmed, and the address key is left out', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved({ version: 4 }) });
    await typeInto(input(panel(), 'staff-email'), ' new@example.test ');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toEqual({ gender: 'female', birth_date: '1990-03-07', expected_version: 3, email: 'new@example.test' });
  });

  it('a changed start date is sent as started_on', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved({ version: 4 }) });
    await typeInto(input(panel(), 'edit-details-started-on'), '2024-07-01');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toMatchObject({ started_on: '2024-07-01' });
    expect(detailsBody(call)).not.toHaveProperty('email');
  });

  it('the own row has no email or address input, keeps them as text, and sends neither key', async () => {
    const own = row('s1', 1, 'Mia Boss', ['manager'], { version: 1, name_en: 'Mia', email: 'mia@example.test' });
    const m = mount('manager', { updateStaffNames: () => ({ ...own, version: 2 }) }, [[own, EDITED(), ROWS()[2]!]]);
    await ready(m.host);
    await openRow(m.host, 's1');
    await click(tag(panelOf(m.host, 's1'), 'staff-edit'));
    const panel = panelOf(m.host, 's1');
    expect(panel.querySelector('[data-testid="staff-email"]')).toBeNull();
    expect(panel.querySelector('[data-testid^="staff-address"]')).toBeNull();
    expect(tag(panel, 'staff-field-email').textContent).toContain('mia@example.test');
    await typeEn(panel, 'Mia B');
    await click(save(panel));
    await vi.waitFor(() => expect(calls(m.call, 'updateStaffNames')).toHaveLength(1));
    expect(calls(m.call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('an invalid email shows its message and sends nothing', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved() });
    await typeInto(input(panel(), 'staff-email'), 'not-an-email');
    await click(save(panel()));
    expect(panel().textContent).toContain('The email address is not valid.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('an emptied email that the row had shows Required and sends nothing', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved() });
    await typeInto(input(panel(), 'staff-email'), '');
    await click(save(panel()));
    expect(tag(panel(), 'staff-field-email').textContent).toContain('This field is required.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('a street without a city shows the address error and sends nothing', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved() }, [LIST({ home_address: null })]);
    await typeInto(input(panel(), 'staff-address-street'), 'Ben Yehuda');
    await click(save(panel()));
    expect(tag(panel(), 'staff-field-address').textContent).toContain('This field is required.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('a name with no letters sends nothing and shows the names rule', async () => {
    const { panel, call } = await editing({ updateStaffNames: saved() });
    await typeEn(panel(), '1234');
    await click(save(panel()));
    expect(calls(call, 'updateStaffNames')).toHaveLength(0);
    expect(panel().querySelector('.field-error')).not.toBeNull();
  });

  it('an incomplete start date shows its message and sends nothing', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved() });
    await typeInto(input(panel(), 'edit-details-started-on'), '1979-12-31');
    await click(save(panel()));
    expect(panel().textContent).toContain('The date must be between 1980 and one year from today.');
    expect(calls(call, 'updateStaffDetails')).toHaveLength(0);
  });

  it('success ends edit mode, keeps the row open, reads the list again and shows Details saved', async () => {
    const { host, panel, call } = await editing({ updateStaffNames: saved({ version: 4 }) });
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(host.textContent).toContain('Details saved'));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull();
    expect(panel().querySelector('[data-testid="staff-edit"]')).not.toBeNull();
  });

  it('a refusal keeps edit mode and the draft, shows the failure in a banner inside the card and reads the list again', async () => {
    const { panel, call } = await editing({ updateStaffNames: () => problem('FORBIDDEN', 403) });
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(panel().querySelector('[role="alert"], .banner')).not.toBeNull());
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    expect(panel().querySelector('[data-testid="staff-save"]')).not.toBeNull();
  });

  it('VERSION_CONFLICT keeps the draft, reads the list again, and the next Save succeeds with the new version', async () => {
    let n = 0;
    const { panel, call } = await editing(
      { updateStaffNames: () => (n++ === 0 ? problem('VERSION_CONFLICT') : EDITED({ version: 8 })) },
      [LIST(), LIST({ version: 7 })],
    );
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffNames')).toHaveLength(2));
    expect((calls(call, 'updateStaffNames')[1]![3] as { expected_version: number }).expected_version).toBe(7);
  });

  it('names saved and details refused: the next Save sends only the details, with the new version', async () => {
    let n = 0;
    const { panel, call } = await editing(
      {
        updateStaffNames: saved({ version: 4 }),
        updateStaffDetails: () => (n++ === 0 ? problem('DETAILS_INCOMPLETE', 400) : EDITED({ version: 6 })),
      },
      [LIST(), LIST({ version: 4, name_en: 'Dana C' })],
    );
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'edit-details-gender-male'));
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    expect(calls(call, 'updateStaffNames')).toHaveLength(1);
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(2));
    expect(calls(call, 'updateStaffNames')).toHaveLength(1);
    expect(detailsBody(call, 1)).toEqual({ gender: 'male', birth_date: '1990-03-07', expected_version: 4 });
  });

  it('a list read again while editing (a confirmed roles window) keeps edit mode and the draft, and Save uses the new version', async () => {
    const { host, panel, call } = await editing(
      { changeStaffRoles: () => EDITED({ version: 7, roles: ['trainer'] }), updateStaffNames: saved({ version: 8 }) },
      [LIST(), LIST({ version: 7, roles: ['trainer'] })],
    );
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'staff-roles'));
    const w = dialog(host);
    await click(chip(w, 'receptionist'));
    await typeArea(field(w, 'Reason'), 'Moved');
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'staffList')).toHaveLength(2));
    await vi.waitFor(() => expect(host.textContent).toContain('Roles updated'));
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffNames')).toHaveLength(1));
    expect((calls(call, 'updateStaffNames')[0]![3] as { expected_version: number }).expected_version).toBe(7);
  });

  it('the person now outranks the viewer after a read: edit mode ends, the draft is dropped, the card stays open without a pencil', async () => {
    const { host, panel } = await editing({ updateStaffNames: () => problem('VERSION_CONFLICT') }, [LIST(), LIST({ roles: ['manager'], version: 9 })], 'vice_manager');
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull());
    expect(panel().querySelector('[data-testid="staff-edit"]')).toBeNull();
    expect(panel().querySelector('[data-testid="staff-field-name-en"] input')).toBeNull();
    expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull();
  });

  it('the person leaves the list while edited: the row closes and edit mode ends', async () => {
    const { host, panel } = await editing({ updateStaffNames: () => problem('VERSION_CONFLICT') }, [LIST(), [ROWS()[0]!, ROWS()[2]!]]);
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).toBeNull());
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
    expect(host.querySelector('[data-testid="staff-save"]')).toBeNull();
  });

  it('Cancel with nothing changed leaves edit mode at once', async () => {
    const { host, panel } = await editing();
    await click(tag(panel(), 'staff-cancel'));
    expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull();
    expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull();
  });

  it('Cancel with a change asks; Keep editing returns to the draft, Discard changes drops it', async () => {
    const { host, panel } = await editing();
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'staff-cancel'));
    expect(tag(host, 'staff-discard')).toBeTruthy();
    expect(dialog(host).textContent).toContain('Discard the changes?');
    expect(tag(host, 'staff-discard-keep').textContent).toBe('Keep editing');
    expect(tag(host, 'staff-discard-confirm').textContent).toBe('Discard changes');
    await click(tag(host, 'staff-discard-keep'));
    expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull();
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    await click(tag(panel(), 'staff-cancel'));
    await click(tag(host, 'staff-discard-confirm'));
    expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull();
    expect(tag(panel(), 'staff-field-name-en').textContent).toContain('Dana Coach');
    await click(tag(panel(), 'staff-edit'));
    expect(input(panel(), 'edit-names-en').value).toBe('Dana Coach');
  });

  it('Escape with nothing changed leaves at once; with a change it asks', async () => {
    const { host, panel } = await editing();
    await key('Escape');
    expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull();
    await click(tag(panel(), 'staff-edit'));
    await typeEn(panel(), 'Dana C');
    await key('Escape');
    expect(host.querySelector('[data-testid="staff-discard"]')).not.toBeNull();
    expect(panel().querySelector('[data-testid="staff-save"]')).not.toBeNull();
  });

  it('Escape while a window is open does not touch edit mode', async () => {
    const { host, panel } = await editing();
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'staff-roles'));
    expect(dialog(host)).toBeTruthy();
    await key('Escape');
    expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull();
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
  });

  it('the heading with a change asks first; Discard changes then collapses the card', async () => {
    const { host, panel } = await editing();
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'staff-panel-head'));
    expect(host.querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
    await click(tag(host, 'staff-discard-confirm'));
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
  });

  it('the heading with no change collapses at once', async () => {
    const { host, panel } = await editing();
    await click(tag(panel(), 'staff-panel-head'));
    expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull();
    expect(host.querySelector('[data-testid="staff-row-open"]')).toBeNull();
  });

  it("another row's head with a change asks first; Keep editing stays, Discard changes opens that row", async () => {
    const { host, panel } = await editing();
    await typeEn(panel(), 'Dana C');
    await click(tag(rowOf(host, 's3'), 'staff-row-head'));
    await click(tag(host, 'staff-discard-keep'));
    expect(panelOf(host, 's2')).toBeTruthy();
    expect(rowOf(host, 's3').querySelector('[data-testid="staff-row-open"]')).toBeNull();
    await click(tag(rowOf(host, 's3'), 'staff-row-head'));
    await click(tag(host, 'staff-discard-confirm'));
    expect(rowOf(host, 's3').querySelector('[data-testid="staff-row-open"]')).not.toBeNull();
    expect(rowOf(host, 's2').querySelector('[data-testid="staff-row-open"]')).toBeNull();
    expect(host.querySelector('[data-testid="staff-save"]')).toBeNull();
  });

  it('the roles pencil, the access switch and the sign-out button show in edit mode only', async () => {
    const m = mount('manager', {}, [LIST()]);
    await ready(m.host);
    await openRow(m.host, 's2');
    for (const id of ['staff-roles', 'staff-access', 'staff-revoke-sessions', 'staff-names']) expect(panelOf(m.host).querySelector(`[data-testid="${id}"]`), id).toBeNull();
    await click(tag(panelOf(m.host), 'staff-edit'));
    expect(tag(tag(panelOf(m.host), 'staff-field-roles'), 'staff-roles').getAttribute('aria-label')).toBe('Change roles');
    expect(tag(tag(panelOf(m.host), 'staff-field-access'), 'staff-access').getAttribute('role')).toBe('switch');
    expect(tag(panelOf(m.host), 'staff-revoke-sessions').textContent).toBe('Sign out of this branch on all devices');
    expect(panelOf(m.host).querySelector('[data-testid="staff-names"]')).toBeNull();
  });

  it('the own row has none of the three in edit mode', async () => {
    const m = mount('manager', {}, [LIST()]);
    await ready(m.host);
    await openRow(m.host, 's1');
    await click(tag(panelOf(m.host, 's1'), 'staff-edit'));
    for (const id of ['staff-roles', 'staff-access', 'staff-revoke-sessions']) expect(panelOf(m.host, 's1').querySelector(`[data-testid="${id}"]`), id).toBeNull();
  });

  it('without staff.access the access stays text in edit mode; without staff.sessions_revoke there is no sign-out', async () => {
    const { panel } = await editing({}, [LIST()], 'vice_manager', false, false);
    expect(panel().querySelector('[data-testid="staff-save"]')).not.toBeNull();
    expect(panel().querySelector('[data-testid="staff-access"]')).toBeNull();
    expect(tag(panel(), 'staff-field-access').textContent).toContain('Active');
    expect(panel().querySelector('[data-testid="staff-revoke-sessions"]')).toBeNull();
    expect(panel().querySelector('[data-testid="staff-roles"]')).not.toBeNull();
  });

  it('the sign-out window asks with the name, sends one revoke with the reason, shows the feedback and keeps the draft', async () => {
    const { host, panel, call } = await editing({ revokeStaffSessions: () => ({ revoked: 1 }) });
    await typeEn(panel(), 'Dana C');
    await click(tag(panel(), 'staff-revoke-sessions'));
    const w = dialog(host);
    expect(w.textContent).toContain('Sign Dana Coach out of this branch on all devices?');
    await typeArea(field(w, 'Reason'), ' Lost phone ');
    await press(w, 'Sign out of this branch on all devices');
    await vi.waitFor(() => expect(calls(call, 'revokeStaffSessions')).toHaveLength(1));
    expect(calls(call, 'revokeStaffSessions')[0]!.slice(1, 4)).toEqual(['b1', 's2', { reason: 'Lost phone' }]);
    await vi.waitFor(() => expect(host.textContent).toContain('Dana Coach was signed out of this branch on all devices.'));
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    expect(panel().querySelector('[data-testid="staff-save"]')).not.toBeNull();
  });

  it('the sign-out window with no reason sends nothing; a refusal shows inside the window', async () => {
    const { host, panel, call } = await editing({ revokeStaffSessions: () => problem('STAFF_GRANT_REQUIRED', 403) });
    await click(tag(panel(), 'staff-revoke-sessions'));
    const w = dialog(host);
    await press(w, 'Sign out of this branch on all devices');
    expect(w.textContent).toContain('Please write a reason');
    expect(calls(call, 'revokeStaffSessions')).toHaveLength(0);
    await typeArea(field(w, 'Reason'), 'x');
    await press(w, 'Sign out of this branch on all devices');
    await vi.waitFor(() => expect(calls(call, 'revokeStaffSessions')).toHaveLength(1));
    expect(dialog(host).textContent).not.toContain('was signed out');
  });
});

describe('a list read again while editing: untouched fields follow the stored values (lost update)', () => {
  it('someone else changed the address, nothing typed: Save stays disabled and the inputs show the new address', async () => {
    const { panel, call } = await editing({}, [LIST(), LIST({ version: 4, home_address: ELSEWHERE })]);
    await readAgain(call, 2);
    await vi.waitFor(() => expect(input(panel(), 'staff-address-street').value).toBe('Allenby'));
    expect(save(panel()).disabled).toBe(true);
  });

  it('after that read, typing only an email sends the email, not the old address, with the new version', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved({ version: 5 }) }, [LIST(), LIST({ version: 4, home_address: ELSEWHERE })]);
    await readAgain(call, 2);
    await vi.waitFor(() => expect(input(panel(), 'staff-address-street').value).toBe('Allenby'));
    await typeInto(input(panel(), 'staff-email'), 'new@example.test');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toEqual({ gender: 'female', birth_date: '1990-03-07', expected_version: 4, email: 'new@example.test' });
    expect(detailsBody(call)).not.toHaveProperty('home_address');
  });

  it('someone else changed the English name, the viewer typed the Hebrew one: the names body carries both, the English as stored now', async () => {
    const { panel, call } = await editing({ updateStaffNames: saved({ version: 5 }) }, [LIST(), LIST({ version: 4, name_en: 'Dana Cohen' })]);
    await readAgain(call, 2);
    await vi.waitFor(() => expect(input(panel(), 'edit-names-en').value).toBe('Dana Cohen'));
    await typeInto(input(panel(), 'edit-names-he'), 'דנה כהן');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffNames')).toHaveLength(1));
    expect(calls(call, 'updateStaffNames')[0]![3]).toEqual({ name_he: 'דנה כהן', name_en: 'Dana Cohen', expected_version: 4 });
  });

  it('someone else changed the gender, the viewer typed only an email: the details body carries the stored gender', async () => {
    const { panel, call } = await editing({ updateStaffDetails: saved({ version: 5 }) }, [LIST(), LIST({ version: 4, gender: 'male' })]);
    await readAgain(call, 2);
    await vi.waitFor(() => expect(tag(panel(), 'edit-details-gender-male').getAttribute('aria-pressed')).toBe('true'));
    await typeInto(input(panel(), 'staff-email'), 'new@example.test');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toEqual({ gender: 'male', birth_date: '1990-03-07', expected_version: 4, email: 'new@example.test' });
  });

  it('someone else changed the birth date and the email, the viewer typed only a street: neither is sent back', async () => {
    const { panel, call } = await editing(
      { updateStaffDetails: saved({ version: 5 }) },
      [LIST(), LIST({ version: 4, birth_date: '1991-04-08', email: 'else@example.test' })],
    );
    await readAgain(call, 2);
    await vi.waitFor(() => expect(input(panel(), 'edit-details-birth-date').value).toBe('1991-04-08'));
    expect(input(panel(), 'staff-email').value).toBe('else@example.test');
    await typeInto(input(panel(), 'staff-address-street'), 'Ben Yehuda');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffDetails')).toHaveLength(1));
    expect(detailsBody(call)).toEqual({
      gender: 'female',
      birth_date: '1991-04-08',
      expected_version: 4,
      home_address: { city_code: 5000, street: 'Ben Yehuda', house_number: '12' },
    });
  });

  it('a field the viewer typed keeps the typed text across the read and is sent', async () => {
    const { panel, call } = await editing({ updateStaffNames: saved({ version: 5 }) }, [LIST(), LIST({ version: 4, name_en: 'Dana Cohen' })]);
    await typeEn(panel(), 'Dana C');
    await readAgain(call, 2);
    expect(input(panel(), 'edit-names-en').value).toBe('Dana C');
    await click(save(panel()));
    await vi.waitFor(() => expect(calls(call, 'updateStaffNames')).toHaveLength(1));
    expect(calls(call, 'updateStaffNames')[0]![3]).toEqual({ name_he: NAME_HE, name_en: 'Dana C', expected_version: 4 });
  });
});

describe('the discard question and a save that succeeds', () => {
  it('a save that succeeds while the question is open closes the question and leaves the card in the read view', async () => {
    let release: (v: unknown) => void = () => {};
    const { host, panel } = await editing({ updateStaffNames: () => new Promise((r) => (release = r)) });
    await typeEn(panel(), 'Dana C');
    await click(save(panel()));
    await key('Escape');
    expect(tag(host, 'staff-discard')).toBeTruthy();
    await act(async () => release(EDITED({ version: 4 })));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="staff-discard"]')).toBeNull());
    expect(panel().querySelector('[data-testid="staff-save"]')).toBeNull();
    expect(panel().querySelector('[data-testid="staff-edit"]')).not.toBeNull();
  });
});
