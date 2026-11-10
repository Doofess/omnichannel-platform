import type { Appointment, Tour } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { appt, installApi, type Handler } from '../calendar/fakeApi';
import { render } from '../helpers';
import { powersOf } from '../powers';

export const en = { language: 'en', form_of_address: null } as const;

/** Monday 26 October 2026 is winter time (UTC+2): 10:00 local is 08:00Z. */
export const TOUR_ACTIONS = ['move', 'cancel', 'edit_guest', 'mark', 'prepared_whatsapp'] as const;

export function tour(over: Partial<Tour> = {}): Tour {
  return {
    id: 'T1',
    branch_id: 'b1',
    giver_staff_id: 'R1',
    giver_name: 'Rina',
    starts_at: '2026-10-26T08:00:00Z',
    ends_at: '2026-10-26T08:10:00Z',
    status: 'confirmed',
    guest: { name: 'Gal Cohen', phone_e164: '+972501234567' },
    guest_erased: false,
    attended: null,
    joined: false,
    joined_source: null,
    cancel_reason: null,
    cancel_note: null,
    created_by_name: 'Rina',
    version: 1,
    allowed_actions: [...TOUR_ACTIONS],
    colour: { key: 'violet' },
    ...over,
  };
}

export const GIVERS = [
  { staff_id: 'R1', display_name: 'Rina', free: true },
  { staff_id: 'R2', display_name: 'Ron', free: false },
];

export const problem = (code: string, extra: Record<string, unknown> = {}) => ({
  ok: false,
  problem: { status: 409, code, fieldErrors: [], ...extra },
});

type Q = { from: string; to: string; giver_staff_id?: string };

/** The fake server for the calendar, the desk and the tour routes. */
export function serve(opts: { tours?: Tour[]; appts?: Appointment[]; handlers?: Record<string, Handler> } = {}) {
  const tours = opts.tours ?? [];
  const appts = opts.appts ?? [];
  return installApi({
    calendar: () => appts,
    appointments: () => ({ data: appts, page: { has_more: false, next_cursor: null } }),
    providers: () => PROVIDERS.slice(0, 2),
    observances: () => ({ observances: [] }),
    appointmentTypes: () => TYPES,
    myCard: () => ({ staff_id: 'S1', display_name: 'Dana Trainer' }),
    tours: (_b, _r, q) => tours.filter((x) => x.starts_at >= (q as Q).from && x.starts_at < (q as Q).to && (!(q as Q).giver_staff_id || x.giver_staff_id === (q as Q).giver_staff_id)),
    tour: (_b, id) => tours.find((x) => x.id === id),
    tourGivers: () => GIVERS,
    ...opts.handlers,
  });
}

export function mount(role: StaffRole = 'receptionist', ownStaffId = 'R1', day = '2026-10-26') {
  return render(
    <Providers me={en}>
      <CalendarPage branchId="b1" roles={[role]} ownStaffId={ownStaffId} initialDay={day} accountId="acc1" staff={powersOf(role)} />
    </Providers>,
  );
}

export const callsOf = (call: ReturnType<typeof installApi>, name: string) => call.mock.calls.filter((c) => c[0] === name);
export const must = <T,>(v: T | null | undefined, what: string): T => {
  if (v === null || v === undefined) throw new Error(`${what} not found`);
  return v;
};
export { appt };
