import { powersOf } from '../powers';
import { act } from 'react';
import { expect, vi } from 'vitest';
import type { Appointment, AppointmentType, Member, Provider } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { appt, flush, installApi, type Handler } from '../calendar/fakeApi';
import { click, render, typeInto } from '../helpers';

export const en = { language: 'en', form_of_address: null } as const;

const profile = (kind: 'trainer' | 'consultant') => [{ id: `p-${kind}`, branch_id: 'b1', kind, enabled: true }];
export const PROVIDERS = [
  { id: 'S1', display_name: 'Dana Trainer', provider_profiles: profile('trainer') },
  { id: 'S2', display_name: 'Eli Trainer', provider_profiles: profile('trainer') },
  { id: 'C1', display_name: 'Noa Consultant', provider_profiles: profile('consultant') },
  { id: 'C9', display_name: 'Eli C', provider_profiles: profile('consultant') },
] as Provider[];

const type = (id: string, kind: string, name: string): AppointmentType =>
  ({ id, branch_id: 'b1', kind, name_he: name, name_en: name, color: '#000000', default_duration_minutes: 60, enabled: true, version: 1 }) as AppointmentType;
export const TYPES = [
  type('T1', 'trainer_session', 'Personal session'),
  type('T2', 'consultant_meeting', 'Counselling meeting'),
  type('T3', 'couples_session', 'Couples session'),
];

const credit = { available: 5, total: 10, used: 5, expires_on: null };
export const member = (over: Partial<Member> = {}): Member =>
  ({
    id: 'M1',
    branch_id: 'b1',
    display_name: 'Dana Levi',
    form_of_address: null,
    phone_e164: '+972501234567',
    active: true,
    membership_expires_on: null,
    membership_current: true,
    bookable: true,
    admission_state: 'admitted',
    assigned_trainer: { staff_id: 'S1', display_name: 'Dana Trainer' },
    credit,
    couples_credit: null,
    counselling_credit: credit,
    assigned_consultant: { staff_id: 'C1', display_name: 'Noa Consultant' },
    couple_id: null,
    partner: null,
    version: 3,
    ...over,
  }) as unknown as Member;

/** Free time on Monday 26 Oct 2026 (winter, UTC+2: 09:00-11:00 local) and Thursday 22 Oct (summer, UTC+3: 09:00-11:00). */
const WINDOWS = [
  { period_id: 'p1', state: 'published_locked', period_version: 1, starts_at: '2026-10-26T07:00:00Z', ends_at: '2026-10-26T09:00:00Z' },
  { period_id: 'p2', state: 'published_locked', period_version: 1, starts_at: '2026-10-22T06:00:00Z', ends_at: '2026-10-22T08:00:00Z' },
];

export const problem = (code: string, extra: Record<string, unknown> = {}) => ({
  ok: false,
  problem: { status: 409, code, fieldErrors: [], ...extra },
});

export function installBookApi(handlers: Record<string, Handler> = {}) {
  return installApi({
    calendar: () => [],
    providers: () => PROVIDERS,
    observances: () => ({ observances: [] }),
    appointmentTypes: () => TYPES,
    myCard: () => ({ staff_id: 'S1', display_name: 'Dana Trainer' }),
    availability: () => ({
      provider_staff_id: 'S1',
      appointment_type_id: 'T1',
      duration_minutes: 60,
      timezone: 'Asia/Jerusalem',
      from: '',
      to: '',
      free_windows: WINDOWS,
      eligibility: { bookable: true, reason_codes: [] },
    }),
    members: () => ({ data: [member()], next_cursor: null }),
    appointment: (_b, id) => booked(String(id)),
    ...handlers,
  });
}

export const booked = (id = 'A1', over: Partial<Appointment> = {}): Appointment =>
  appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z', { id, member: { id: 'M1', display_name: 'Dana Levi' }, ...over });

export function mountCalendar(props: Partial<Parameters<typeof CalendarPage>[0]> = {}, day = '2026-10-25') {
  return render(
    <Providers me={en}>
      <CalendarPage branchId="b1" roles={['manager']} initialDay={day} staff={powersOf(props.role ?? props.roles?.[0] ?? 'manager')} {...props} />
    </Providers>,
  );
}

export const must = <T extends Element>(el: T | null | undefined, what: string): T => {
  expect(el, what).not.toBeNull();
  expect(el, what).toBeDefined();
  return el!;
};

export const dialogOf = (host: ParentNode, title = 'Book an appointment') =>
  host.querySelector<HTMLDialogElement>(`dialog[aria-label="${title}"]`);

/** A primary click at `y` px from the top of a day column (the jsdom rect starts at 0). */
export async function clickColumn(host: ParentNode, day: string, y: number) {
  const col = must(host.querySelector<HTMLElement>(`.tg-col[data-day="${day}"]`), `column ${day}`);
  await act(async () => {
    // A click is the end of a press: the column only opens a new appointment for one that began on it.
    const press = { bubbles: true, cancelable: true, button: 0, buttons: 1, clientY: y, pointerId: 1, isPrimary: true };
    col.dispatchEvent(typeof PointerEvent === 'function' ? new PointerEvent('pointerdown', press) : Object.assign(new MouseEvent('pointerdown', press), { pointerId: 1, isPrimary: true }));
    col.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientY: y }));
  });
  await flush();
}

/** Sets a native select the way a person's pick does. */
export async function selectOption(select: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

/** Picks the type and then the staff member in the open booking dialog (a lone staff member needs no pick). */
export async function chooseTypeAndStaff(host: ParentNode, typeId: string, staffId?: string, title = 'Book an appointment') {
  const d = must(dialogOf(host, title), 'book dialog');
  await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type select'), typeId);
  const staff = d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]');
  if (staffId && staff) await selectOption(staff, staffId);
}

/** Types in the member search, waits out the 250 ms debounce and picks the option. */
export async function pickMember(host: ParentNode, name = 'Dana Levi') {
  const input = must(host.querySelector<HTMLInputElement>('dialog [role="combobox"]'), 'member search');
  await typeInto(input, name.slice(0, 2).toLowerCase());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 320));
  });
  await flush();
  const option = [...host.querySelectorAll<HTMLElement>('dialog [role="option"]')].find((o) => o.textContent?.includes(name));
  await click(must(option, `option ${name}`));
}

export const bookCalls = (call: ReturnType<typeof vi.fn>) => call.mock.calls.filter((c) => c[0] === 'book');
