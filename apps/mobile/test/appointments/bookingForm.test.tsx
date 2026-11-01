import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { errorMessage } from '@omni/strings';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { BookingForm, typesForRole } from '../../src/appointments/BookingForm';
import { addDays, rangeOf, todayLocal, weekOf, type PlainDate } from '../../src/appointments/time';
import { useDateText } from '../../src/calendar/dates';
import { Text } from '../../src/ui/Text';
import { staffCard } from '../cards/fixtures';
import { expectSuccess, he, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, apptPage, memberRecord, memberTrainerWithId } from './fixtures';

const mockDismissTo = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: mockDismissTo, replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const OWN = '33333333-3333-4333-8333-333333333333';
const TRAINER_2 = '77777777-7777-4777-8777-777777777777';
const CONSULTANT = '88888888-8888-4888-8888-888888888888';
const T_PERSONAL = '44444444-4444-4444-8444-444444444444';
const T_STRENGTH = '55555555-5555-4555-8555-555555555555';
const T_CONSULT = '66666666-6666-4666-8666-666666666666';
const T_COUPLES = '99999999-9999-4999-8999-999999999999';
const M1 = '22222222-2222-4222-8222-222222222222';
const M2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const type = (id: string, name: string, kind: string) => ({
  id,
  branch_id: PILOT_BRANCH,
  kind,
  name_he: name,
  name_en: null,
  color: '#3B82F6',
  default_duration_minutes: 60,
  enabled: true,
  version: 1,
});
const TYPES = [
  type(T_PERSONAL, 'אימון אישי', 'trainer_session'),
  type(T_STRENGTH, 'אימון כוח', 'trainer_session'),
  type(T_CONSULT, 'ייעוץ', 'consultant_meeting'),
  type(T_COUPLES, 'אימון זוגי', 'couples_session'),
];
const prov = (id: string, name: string, kind: 'trainer' | 'consultant') => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind, enabled: true }],
});

// The whole file runs at Monday 08:00 in Asia/Jerusalem, pinned before `day` below is computed: tomorrow and the day
// after are then in the shown week. On a real Friday or Saturday `day` falls in next week and moves the form there (#40).
const clock = jest.spyOn(Temporal.Now, 'instant').mockReturnValue(Temporal.Instant.from('2026-10-26T06:00:00Z'));
afterAll(() => clock.mockRestore());

const day = addDays(todayLocal(), 2);
const at = (h: number, d = day) =>
  d.toZonedDateTime({ timeZone: PILOT_TIME_ZONE, plainTime: Temporal.PlainTime.from({ hour: h }) }).toInstant().toString();
const windowOf = (from: number, to: number, state = 'published_locked') => ({
  period_id: 'p1',
  state,
  period_version: 1,
  starts_at: at(from),
  ends_at: at(to),
});
const avail = (windows: unknown[], over: Record<string, unknown> = {}) => ({
  provider_staff_id: OWN,
  appointment_type_id: T_PERSONAL,
  duration_minutes: 60,
  timezone: PILOT_TIME_ZONE,
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
  ...over,
});

const meWith = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});

const asRole = async (role: string) => {
  await AsyncStorage.setItem('acting-role', role);
  mockApi.myCard.mockResolvedValue(role === 'trainer' ? staffCard({ staff_id: OWN }) : null);
};

beforeEach(async () => {
  resetMocks();
  mockDismissTo.mockReset();
  await AsyncStorage.clear();
  await asRole('trainer');
  mockApi.appointmentTypes.mockResolvedValue(TYPES);
  mockApi.providers.mockResolvedValue([
    prov(OWN, 'Noa', 'trainer'),
    prov(TRAINER_2, 'Gil', 'trainer'),
    prov(CONSULTANT, 'Avi', 'consultant'),
  ]);
  mockApi.members.mockResolvedValue(apptPage([memberRecord({ id: M1, display_name: 'Dana' })]));
  mockApi.availability.mockResolvedValue(avail([windowOf(10, 12)]));
});

const pickMember = async (id = M1) => {
  await fireEvent.press(await screen.findByTestId(`member-${id}`));
};
const pickTime = async () => {
  await fireEvent.press(await screen.findByTestId(`time-${at(10)}`));
};
const toConfirm = async () => {
  await pickMember();
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
};
const baseBody = { member_id: M1, provider_staff_id: OWN, appointment_type_id: T_PERSONAL, starts_at: at(10) };
const problem = (code: string, extra: Record<string, unknown> = {}) =>
  new ApiProblem({ status: 409, code, message: 'x', ...extra });

it('typesForRole offers each role its own kinds; couples types go to trainer, consultant and manager only', () => {
  const ids = (role: Parameters<typeof typesForRole>[1]) => typesForRole(TYPES as never, role).map((x) => x.id);
  expect(ids('trainer')).toEqual([T_PERSONAL, T_STRENGTH, T_COUPLES]);
  expect(ids('consultant')).toEqual([T_PERSONAL, T_STRENGTH, T_CONSULT, T_COUPLES]);
  expect(ids('receptionist')).toEqual([T_CONSULT]);
  expect(ids('manager')).toEqual([T_PERSONAL, T_STRENGTH, T_CONSULT, T_COUPLES]);
  expect(ids('member')).toEqual([]);
});

it('trainer: type list has the couples type but no consultant meeting; provider locked to self', async () => {
  await renderScreen(<BookingForm />, meWith('trainer'));
  await screen.findByTestId(`book-type-${T_PERSONAL}`);
  expect(screen.getByTestId(`book-type-${T_STRENGTH}`)).toBeTruthy();
  expect(screen.queryByTestId(`book-type-${T_CONSULT}`)).toBeNull();
  expect(screen.getByTestId(`book-type-${T_COUPLES}`)).toBeTruthy();
  expect(screen.queryByTestId('provider-picker')).toBeNull();
  expect(mockApi.providers).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(mockApi.members).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'trainer',
      expect.objectContaining({ assigned_trainer_id: OWN }),
    ),
  );
});

it('receptionist: only consultant-meeting types', async () => {
  await asRole('receptionist');
  mockApi.appointmentTypes.mockResolvedValue([...TYPES, type('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'פגישת מכירה', 'consultant_meeting')]);
  await renderScreen(<BookingForm />, meWith('receptionist'));
  await screen.findByTestId(`book-type-${T_CONSULT}`);
  expect(screen.getByTestId('book-type-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toBeTruthy();
  expect(screen.queryByTestId(`book-type-${T_PERSONAL}`)).toBeNull();
  expect(screen.queryByTestId(`book-type-${T_COUPLES}`)).toBeNull();
});

it('member search filters by the trainer for a trainer session', async () => {
  await asRole('manager');
  await renderScreen(<BookingForm providerId={TRAINER_2} typeId={T_PERSONAL} />, meWith('manager'));
  await screen.findByTestId(`member-${M1}`);
  const q = mockApi.members.mock.calls.at(-1)![2];
  expect(q.assigned_trainer_id).toBe(TRAINER_2);
});

it('member search does not filter by trainer for a consultant meeting', async () => {
  await asRole('receptionist');
  await renderScreen(<BookingForm providerId={CONSULTANT} />, meWith('receptionist'));
  await screen.findByTestId(`member-${M1}`);
  const q = mockApi.members.mock.calls.at(-1)![2];
  expect('assigned_trainer_id' in q).toBe(false);
});

it('member search is debounced and sends the typed text', async () => {
  await renderScreen(<BookingForm />, meWith('trainer'));
  await screen.findByTestId(`member-${M1}`);
  mockApi.members.mockClear();
  await fireEvent.changeText(screen.getByTestId('member-search'), 'da');
  await fireEvent.changeText(screen.getByTestId('member-search'), 'dan');
  expect(mockApi.members).not.toHaveBeenCalled();
  await waitFor(() => expect(mockApi.members).toHaveBeenCalledTimes(1));
  expect(mockApi.members.mock.calls[0]![2]).toEqual({ assigned_trainer_id: OWN, search: 'dan' });
});

it('inactive member is listed but cannot be picked', async () => {
  mockApi.members.mockResolvedValue(
    apptPage([memberRecord({ id: M2, display_name: 'Ron', active: false, bookable: false })]),
  );
  await renderScreen(<BookingForm />, meWith('trainer'));
  const row = await screen.findByTestId(`member-${M2}`);
  expect(within(row).getByText(he('appointments.memberInactive'))).toBeTruthy();
  await fireEvent.press(row);
  expect(screen.queryByTestId('week-strip')).toBeNull();
  expect(mockApi.availability).not.toHaveBeenCalled();
});

it('prefill from a gap preselects provider, type, day and time', async () => {
  await asRole('manager');
  await renderScreen(
    <BookingForm providerId={TRAINER_2} typeId={T_STRENGTH} startsAt={at(10)} />,
    meWith('manager'),
  );
  await screen.findByTestId(`provider-${TRAINER_2}`);
  expect(screen.getByTestId(`provider-${TRAINER_2}`).props.accessibilityState?.selected).toBe(true);
  expect(screen.getByTestId(`book-type-${T_STRENGTH}`).props.accessibilityState?.selected).toBe(true);
  await pickMember();
  await screen.findByTestId('week-strip');
  expect(screen.getByTestId(`week-day-${day.toString()}`).props.accessibilityState?.selected).toBe(true);
  expect((await screen.findByTestId(`time-${at(10)}`)).props.accessibilityState?.selected).toBe(true);
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'manager',
    expect.objectContaining({ provider_staff_id: TRAINER_2, appointment_type_id: T_STRENGTH, member_id: M1 }),
  );
});

it('prefilled time no longer offered leaves no time selected', async () => {
  mockApi.availability.mockResolvedValue(avail([windowOf(12, 14)]));
  await renderScreen(<BookingForm startsAt={at(10)} />, meWith('trainer'));
  await pickMember();
  await screen.findByTestId(`time-${at(12)}`);
  expect(screen.queryByTestId(`time-${at(10)}`)).toBeNull();
  expect(screen.getByTestId(`week-day-${day.toString()}`).props.accessibilityState?.selected).toBe(true);
  expect(screen.queryByTestId('book-open')).toBeNull();
});

it('availability carries member_id once a member is picked; draft starts are labelled', async () => {
  mockApi.availability.mockResolvedValue(avail([windowOf(10, 12, 'draft')]));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await screen.findByTestId(`member-${M1}`);
  expect(mockApi.availability).not.toHaveBeenCalled();
  await pickMember();
  await screen.findByTestId(`time-${at(10)}`);
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'trainer',
    expect.objectContaining({ provider_staff_id: OWN, appointment_type_id: T_PERSONAL, member_id: M1 }),
  );
  expect(within(screen.getByTestId(`time-${at(10)}`)).getByText(he('appointments.draftTag'))).toBeTruthy();
});

it('book sends member_id, provider, type, starts_at', async () => {
  mockApi.book.mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  // Back to the timeline, on the day just booked.
  expect(mockDismissTo).toHaveBeenCalledWith({ pathname: '/(tabs)/appointments', params: { day: day.toString() } });
  const [branch, body, role, m] = mockApi.book.mock.calls[0]!;
  expect(branch).toBe(PILOT_BRANCH);
  expect(role).toBe('trainer');
  expect(body).toEqual(baseBody);
  expect(m).toEqual({ idempotencyKey: expect.any(String) });
});

it('after booking, the timeline opens on the day that was booked, not the first day shown', async () => {
  // Found on the Android walkthrough: booking a later day of the week returned to the first day of that week.
  const week = [...[0, 1, 2, 3, 4, 5, 6].map((i) => addDays(weekOf(day)[0]!, i))];
  const other = week.filter((d) => d.toString() !== day.toString() && Temporal.PlainDate.compare(d, todayLocal()) > 0);
  const first = [day, ...other].sort(Temporal.PlainDate.compare)[0]!;
  const later = [day, ...other].sort(Temporal.PlainDate.compare).at(-1)!;
  expect(first.toString()).not.toBe(later.toString());
  const w = (d: Temporal.PlainDate) => ({ period_id: 'p1', state: 'published_locked', period_version: 1, starts_at: at(10, d), ends_at: at(12, d) });
  mockApi.availability.mockResolvedValue(avail([w(first), w(later)]));
  mockApi.book.mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await fireEvent.press(await screen.findByTestId(`week-day-${later.toString()}`));
  await fireEvent.press(await screen.findByTestId(`time-${at(10, later)}`));
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  expect(mockDismissTo).toHaveBeenCalledWith({ pathname: '/(tabs)/appointments', params: { day: later.toString() } });
});

it('overlap: 409 opens the sheet with the conflict times; confirming resends with overlap_confirmation and a new key', async () => {
  mockApi.book
    .mockRejectedValueOnce(
      problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
        conflicts: [{ starts_at: at(10), ends_at: at(11) }],
        overlapConfirmation: 'tok-1',
      }),
    )
    .mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  const sheet = await screen.findByTestId('overlap-sheet');
  expect(within(sheet).getByText(/10:00/)).toBeTruthy();
  expect(within(sheet).getByText(/11:00/)).toBeTruthy();
  expect(mockDismissTo).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('overlap-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  expect(mockApi.book).toHaveBeenCalledTimes(2);
  expect(mockApi.book.mock.calls[1]![1]).toEqual({ ...baseBody, overlap_confirmation: 'tok-1' });
  expect(mockApi.book.mock.calls[1]![3]).not.toEqual(mockApi.book.mock.calls[0]![3]);
});

it('manager NO_CREDIT offers the override; override resends credit_override with the reason and a new key', async () => {
  await asRole('manager');
  mockApi.book.mockRejectedValueOnce(problem('NO_CREDIT')).mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('NO_CREDIT', { lang: 'he', form: 'slash' }));
  expect(screen.getByText(he('appointments.overrideOffer'))).toBeTruthy();
  await fireEvent.press(screen.getByTestId('override-open'));
  expect(screen.getByTestId('override-confirm').props.accessibilityState?.disabled).toBeFalsy();
  await fireEvent.press(screen.getByTestId('override-confirm'));
  expect(screen.getByTestId('override-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.book).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(screen.getByTestId('override-reason'), 'חבילה בדרך');
  await fireEvent.press(screen.getByTestId('override-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  expect(mockApi.book.mock.calls[1]![1]).toEqual({ ...baseBody, credit_override: { reason: 'חבילה בדרך' } });
  expect(mockApi.book.mock.calls[1]![3]).not.toEqual(mockApi.book.mock.calls[0]![3]);
});

it('manager with an unfunded member sees the provider free time and reaches the override', async () => {
  await asRole('manager');
  // With member_id the server hides every time the member cannot fund; without it, the provider's free time.
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { member_id?: string }) =>
    q.member_id
      ? avail([], { eligibility: { bookable: false, reason_codes: ['NO_CREDIT'] } })
      : avail([windowOf(10, 12)]),
  );
  mockApi.book.mockRejectedValueOnce(problem('NO_CREDIT')).mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await toConfirm();
  expect(mockApi.availability).toHaveBeenCalledWith(PILOT_BRANCH, 'manager', expect.not.objectContaining({ member_id: expect.anything() }));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await fireEvent.press(await screen.findByTestId('override-open'));
  await fireEvent.changeText(screen.getByTestId('override-reason'), 'חבילה בדרך');
  await fireEvent.press(screen.getByTestId('override-confirm'));
  await waitFor(() => expect(mockApi.book).toHaveBeenCalledTimes(2));
  expect(mockApi.book.mock.calls[1]![1]).toEqual({ ...baseBody, credit_override: { reason: 'חבילה בדרך' } });
});

it('a trainer with an unfunded member gets no provider-only availability', async () => {
  mockApi.availability.mockResolvedValue(avail([], { eligibility: { bookable: false, reason_codes: ['NO_CREDIT'] } }));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalled());
  for (const c of mockApi.availability.mock.calls) expect(c[2]).toHaveProperty('member_id', M1);
  expect(screen.queryByTestId(`time-${at(10)}`)).toBeNull();
});

it('the trainer does not get the override', async () => {
  mockApi.book.mockRejectedValue(problem('NO_CREDIT'));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('NO_CREDIT', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('override-open')).toBeNull();
});

it('SLOT_UNAVAILABLE refetches availability and keeps member and day', async () => {
  mockApi.book.mockRejectedValue(problem('SLOT_UNAVAILABLE'));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('SLOT_UNAVAILABLE', { lang: 'he', form: 'slash' }));
  // The week, the first-free-week probe, and the refetch after the refusal.
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalledTimes(3));
  expect(screen.queryByTestId('book-open')).toBeNull();
  expect(screen.getByTestId(`time-${at(10)}`).props.accessibilityState?.selected).toBeFalsy();
  expect(screen.getByTestId(`week-day-${day.toString()}`).props.accessibilityState?.selected).toBe(true);
  expect(screen.getByTestId('member-picked')).toBeTruthy();
  expect(mockDismissTo).not.toHaveBeenCalled();
});

it('timeout then retry reuses the key and one booking results', async () => {
  mockApi.book.mockRejectedValueOnce(new ApiNetworkError('timeout')).mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByTestId('book-error');
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalledTimes(1));
  expect(mockApi.book).toHaveBeenCalledTimes(2);
  const [first, second] = mockApi.book.mock.calls;
  expect(second![1]).toEqual(first![1]);
  expect(second![3]).toEqual(first![3]);
});

// ---- couples (plan 19, Task 5)
const PARTNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const linked = (id: string, name: string, partner: string) =>
  memberRecord({ id, display_name: name, couple_id: 'cp1', partner: { member_id: PARTNER, display_name: partner } });
const couplesBody = { ...baseBody, appointment_type_id: T_COUPLES };
const toCouplesConfirm = async () => {
  await fireEvent.press(await screen.findByTestId(`book-type-${T_COUPLES}`));
  await pickMember();
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
};

it('a receptionist is never offered the couples type', async () => {
  await asRole('receptionist');
  mockApi.appointmentTypes.mockResolvedValue([...TYPES, type('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'x', 'consultant_meeting')]);
  await renderScreen(<BookingForm />, meWith('receptionist'));
  await screen.findByTestId(`book-type-${T_CONSULT}`);
  expect(screen.queryByTestId(`book-type-${T_COUPLES}`)).toBeNull();
});

it('couples type: unlinked members are disabled with the reason and linked ones show both names when picked', async () => {
  mockApi.members.mockResolvedValue(
    apptPage([memberRecord({ id: M2, display_name: 'Ron' }), linked(M1, 'Dana', 'Eli')]),
  );
  await renderScreen(<BookingForm />, meWith('trainer'));
  await fireEvent.press(await screen.findByTestId(`book-type-${T_COUPLES}`));
  const row = await screen.findByTestId(`member-${M2}`);
  expect(within(row).getByText('לא מקושר/ת לזוג')).toBeTruthy();
  expect(row.props.accessibilityState?.disabled).toBe(true);
  await fireEvent.press(row);
  expect(screen.queryByTestId('member-picked')).toBeNull();
  expect(within(screen.getByTestId(`member-${M1}`)).queryByText('לא מקושר/ת לזוג')).toBeNull();
  await pickMember(M1);
  expect(within(screen.getByTestId('member-picked')).getByText('Dana + Eli')).toBeTruthy();
});

it('personal type: an unlinked member is still bookable (no couples reason)', async () => {
  await renderScreen(<BookingForm />, meWith('trainer'));
  const row = await screen.findByTestId(`member-${M1}`);
  expect(within(row).queryByText('לא מקושר/ת לזוג')).toBeNull();
});

it('switching to a couples type drops an unlinked pick', async () => {
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  expect(screen.getByTestId('member-picked')).toBeTruthy();
  await fireEvent.press(screen.getByTestId(`book-type-${T_COUPLES}`));
  await screen.findByTestId('member-search');
  expect(screen.queryByTestId('member-picked')).toBeNull();
});

it('couples book sends the one member_id and no partner field', async () => {
  mockApi.members.mockResolvedValue(apptPage([linked(M1, 'Dana', 'Eli')]));
  mockApi.book.mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toCouplesConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  const body = mockApi.book.mock.calls[0]![1];
  expect(body).toEqual(couplesBody);
  expect(Object.keys(body).sort()).toEqual(['appointment_type_id', 'member_id', 'provider_staff_id', 'starts_at']);
});

it('manager PARTNER_NO_CREDIT opens the override and resends with credit_override', async () => {
  await asRole('manager');
  mockApi.members.mockResolvedValue(apptPage([linked(M1, 'Dana', 'Eli')]));
  mockApi.book.mockRejectedValueOnce(problem('PARTNER_NO_CREDIT')).mockResolvedValue({ id: 'new' });
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await toCouplesConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('PARTNER_NO_CREDIT', { lang: 'he', form: 'slash' }));
  await fireEvent.press(await screen.findByTestId('override-open'));
  await fireEvent.changeText(screen.getByTestId('override-reason'), 'חבילה בדרך');
  await fireEvent.press(screen.getByTestId('override-confirm'));
  await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
  expect(mockApi.book.mock.calls[1]![1]).toEqual({ ...couplesBody, credit_override: { reason: 'חבילה בדרך' } });
});

// The server honours credit_override for NO_CREDIT only; an expired package blocks new bookings (D115/D138).
it('manager PACKAGE_EXPIRED shows the error and no override', async () => {
  await asRole('manager');
  mockApi.book.mockRejectedValue(problem('PACKAGE_EXPIRED'));
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('PACKAGE_EXPIRED', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('override-open')).toBeNull();
  expect(screen.queryByText(he('appointments.overrideOffer'))).toBeNull();
});

it('manager PARTNER_PACKAGE_EXPIRED shows the error and no override', async () => {
  await asRole('manager');
  mockApi.members.mockResolvedValue(apptPage([linked(M1, 'Dana', 'Eli')]));
  mockApi.book.mockRejectedValue(problem('PARTNER_PACKAGE_EXPIRED'));
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await toCouplesConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('PARTNER_PACKAGE_EXPIRED', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('override-open')).toBeNull();
});

it('manager with an expired-package member does not get the provider-only time list', async () => {
  await asRole('manager');
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { member_id?: string }) =>
    q.member_id
      ? avail([], { eligibility: { bookable: false, reason_codes: ['PACKAGE_EXPIRED'] } })
      : avail([windowOf(10, 12)]),
  );
  await renderScreen(<BookingForm providerId={OWN} />, meWith('manager'));
  await pickMember();
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalled());
  for (const c of mockApi.availability.mock.calls) expect(c[2]).toHaveProperty('member_id', M1);
  expect(screen.queryByTestId(`time-${at(10)}`)).toBeNull();
});

it('a trainer does not get the override for PARTNER_NO_CREDIT', async () => {
  mockApi.members.mockResolvedValue(apptPage([linked(M1, 'Dana', 'Eli')]));
  mockApi.book.mockRejectedValue(problem('PARTNER_NO_CREDIT'));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toCouplesConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('PARTNER_NO_CREDIT', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('override-open')).toBeNull();
});

it('PARTNER_OVERLAP shows its copy and no overlap sheet', async () => {
  mockApi.members.mockResolvedValue(apptPage([linked(M1, 'Dana', 'Eli')]));
  mockApi.book.mockRejectedValue(problem('PARTNER_OVERLAP'));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toCouplesConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('PARTNER_OVERLAP', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('overlap-sheet')).toBeNull();
  expect(mockDismissTo).not.toHaveBeenCalled();
});

it("couples type: the unlinked reason follows the listed member's own form of address (D149)", async () => {
  mockApi.members.mockResolvedValue(
    apptPage([
      memberRecord({ id: M2, display_name: 'Ron', form_of_address: 'feminine' }),
      memberRecord({ id: M1, display_name: 'Dana', form_of_address: 'masculine' }),
    ]),
  );
  await renderScreen(<BookingForm />, meWith('trainer'));
  await fireEvent.press(await screen.findByTestId(`book-type-${T_COUPLES}`));
  expect(within(await screen.findByTestId(`member-${M2}`)).getByText('לא מקושרת לזוג')).toBeTruthy();
  expect(within(screen.getByTestId(`member-${M1}`)).getByText('לא מקושר לזוג')).toBeTruthy();
});

it('a booked appointment opens the confirmation window with the day, time and provider', async () => {
  const made = appt('new', at(10), { provider: { staff_id: OWN, display_name: 'Noa', kind: 'trainer' } });
  mockApi.book.mockResolvedValue(made);
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await expectSuccess(he('feedback.booked'), [whenLine(made.starts_at, made.ends_at), he('appointments.with', { name: 'Noa' })]);
});

it('a refused booking shows the error banner and no confirmation window', async () => {
  mockApi.book.mockRejectedValue(problem('BOOKING_CONFLICT'));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await toConfirm();
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByTestId('book-error');
  expect(screen.queryByTestId('success-modal')).toBeNull();
  expect(mockDismissTo).not.toHaveBeenCalled();
});

// ---- first free week (plan 20 task 4)
const windowOn = (d: PlainDate, from: number, to: number) => ({
  period_id: 'p1',
  state: 'published_locked',
  period_version: 1,
  starts_at: at(from, d),
  ends_at: at(to, d),
});
/** Like the server: only the windows that start inside the asked range. */
const within_ = (q: { from: string; to: string }, windows: { starts_at: string }[]) =>
  windows.filter((w) => w.starts_at >= q.from && w.starts_at < q.to);
const spanDays = (q: { from: string; to: string }) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
/** The week() text for a week, rendered by the real hook so a title is compared with it. */
function ExpectedTitle({ days }: { days: PlainDate[] }) {
  const text = useDateText();
  return <Text testID="expected-title">{text.week(days)}</Text>;
}
const titleOf = () => screen.getByTestId('week-header-title').props.children;

it('opens on the first week with free time and says so', async () => {
  const far = addDays(todayLocal(), 9);
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { from: string; to: string }) =>
    avail(within_(q, [windowOn(far, 10, 12)])),
  );
  await renderScreen(
    <>
      <ExpectedTitle days={weekOf(far)} />
      <BookingForm />
    </>,
    meWith('trainer'),
  );
  await pickMember();
  await screen.findByTestId(`week-day-${far.toString()}`);
  expect(screen.getByText(he('booking.jumped'))).toBeTruthy();
  expect(screen.getByTestId('week-header-title')).toHaveTextContent(screen.getByTestId('expected-title').props.children);
  expect(screen.queryByText(he('booking.noneSoon'))).toBeNull();
  await screen.findByTestId(`time-${at(10, far)}`);
  // The probe covers today ... today + 29 with the week query's parameters.
  const probe = mockApi.availability.mock.calls.map((c) => c[2]).find((q) => spanDays(q) === 30);
  expect(probe).toEqual({
    provider_staff_id: OWN,
    appointment_type_id: T_PERSONAL,
    member_id: M1,
    ...rangeOf(todayLocal(), addDays(todayLocal(), 29)),
  });
});

it('stays and says so when nothing is free in the coming month', async () => {
  mockApi.availability.mockResolvedValue(avail([]));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await screen.findByText(he('booking.noneSoon'));
  expect(screen.queryByText(he('booking.jumped'))).toBeNull();
  expect(screen.getByTestId(`week-day-${todayLocal().toString()}`)).toBeTruthy();
});

it('does not jump when the shown week already has a time', async () => {
  const near = addDays(todayLocal(), 1);
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { from: string; to: string }) =>
    avail(within_(q, [windowOn(near, 10, 12), windowOn(addDays(todayLocal(), 16), 10, 12)])),
  );
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await screen.findByTestId(`week-day-${near.toString()}`);
  await waitFor(() => expect(mockApi.availability.mock.calls.some((c) => spanDays(c[2]) === 30)).toBe(true));
  expect(screen.queryByText(he('booking.jumped'))).toBeNull();
  expect(screen.queryByTestId(`week-day-${addDays(todayLocal(), 16).toString()}`)).toBeNull();
});

it('a later probe result never moves the week back after next week was pressed (Review Focus 5)', async () => {
  const far = addDays(todayLocal(), 16);
  let release: (() => void) | null = null;
  mockApi.availability.mockImplementation((_b: string, _r: string, q: { from: string; to: string }) => {
    const result = avail(within_(q, [windowOn(far, 10, 12)]));
    if (spanDays(q) === 30) return new Promise((res) => (release = () => res(result)));
    return Promise.resolve(result);
  });
  const nextWeek = weekOf(addDays(todayLocal(), 7));
  await renderScreen(
    <>
      <ExpectedTitle days={nextWeek} />
      <BookingForm />
    </>,
    meWith('trainer'),
  );
  await pickMember();
  await waitFor(() => expect(release).not.toBeNull());
  await fireEvent.press(await screen.findByTestId('week-header-next'));
  await screen.findByTestId(`week-day-${nextWeek[0]!.toString()}`);
  await waitFor(() => expect(titleOf()).toBe(screen.getByTestId('expected-title').props.children));
  await act(async () => {
    release!();
  });
  await act(async () => {});
  expect(titleOf()).toBe(screen.getByTestId('expected-title').props.children);
  expect(screen.queryByText(he('booking.jumped'))).toBeNull();
  expect(screen.queryByTestId(`week-day-${far.toString()}`)).toBeNull();
});

it('choosing another provider arms the jump again', async () => {
  await asRole('manager');
  const far = addDays(todayLocal(), 9);
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { provider_staff_id: string; from: string; to: string }) =>
    avail(within_(q, q.provider_staff_id === TRAINER_2 ? [windowOn(far, 10, 12)] : [])),
  );
  await renderScreen(<BookingForm />, meWith('manager'));
  await fireEvent.press(await screen.findByTestId(`provider-${TRAINER_2}`));
  await pickMember();
  await screen.findByTestId(`week-day-${far.toString()}`);
  expect(screen.getByText(he('booking.jumped'))).toBeTruthy();
});

it('the week header pages by week with worded buttons and has no today button', async () => {
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await screen.findByTestId('week-header');
  expect(screen.getByTestId('week-header-next')).toHaveTextContent(he('appointments.nextWeek'));
  expect(screen.queryByTestId('week-header-today')).toBeNull();
  expect(screen.queryByTestId('week-header-prev')).toBeNull(); // the week before today is gone
});

// ---- a member who still fits stays (plan 20, Task 5, ruling 5)
const fit = (assigned: string, over: Record<string, unknown> = {}) =>
  memberRecord({ id: M1, display_name: 'Dana', assigned_trainer: { staff_id: assigned, display_name: 'x' }, ...over });
const asManager = async (types?: string) => {
  await asRole('manager');
  await renderScreen(<BookingForm providerId={OWN} {...(types ? { typeId: types } : {})} />, meWith('manager'));
};

it('a provider change keeps a member assigned to the new trainer', async () => {
  mockApi.members.mockResolvedValue(apptPage([fit(TRAINER_2)]));
  await asManager();
  await pickMember();
  await fireEvent.press(await screen.findByTestId(`provider-${TRAINER_2}`));
  await screen.findByTestId('member-picked');
  expect(screen.queryByTestId('booking-member-dropped')).toBeNull();
});

it('a provider change drops a member of another trainer and says why, with the name', async () => {
  mockApi.members.mockResolvedValue(apptPage([fit(OWN)]));
  await asManager();
  await pickMember();
  await fireEvent.press(await screen.findByTestId(`provider-${TRAINER_2}`));
  await screen.findByTestId('member-search');
  expect(screen.queryByTestId('member-picked')).toBeNull();
  expect(screen.getByTestId('booking-member-dropped')).toHaveTextContent(he('booking.memberNotTrainee', { name: 'Dana' }));
  await pickMember();
  expect(screen.queryByTestId('booking-member-dropped')).toBeNull();
});

it("the drop line follows the dropped member's own form of address", async () => {
  mockApi.members.mockResolvedValue(apptPage([fit(OWN, { form_of_address: 'feminine' })]));
  await asManager();
  await pickMember();
  await fireEvent.press(await screen.findByTestId(`provider-${TRAINER_2}`));
  expect(await screen.findByText('Dana לא משויכת למאמן הזה. צריך לבחור מתאמנת אחרת.')).toBeTruthy();
});

it('personal to couples keeps a linked member of the same trainer', async () => {
  mockApi.members.mockResolvedValue(apptPage([fit(OWN, { couple_id: 'cp1', partner: { member_id: PARTNER, display_name: 'Eli' } })]));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await fireEvent.press(screen.getByTestId(`book-type-${T_COUPLES}`));
  await screen.findByTestId('member-picked');
  expect(screen.queryByTestId('booking-member-dropped')).toBeNull();
});

it('personal to couples drops an unlinked member with the couple reason', async () => {
  mockApi.members.mockResolvedValue(apptPage([fit(OWN)]));
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await fireEvent.press(screen.getByTestId(`book-type-${T_COUPLES}`));
  await screen.findByTestId('member-search');
  expect(screen.getByTestId('booking-member-dropped')).toHaveTextContent(he('booking.memberNotCouple', { name: 'Dana' }));
});

it('a consultant meeting keeps the member whichever provider is chosen', async () => {
  await asRole('manager');
  mockApi.members.mockResolvedValue(apptPage([fit('someone-else')]));
  await renderScreen(<BookingForm providerId={CONSULTANT} typeId={T_CONSULT} />, meWith('manager'));
  await pickMember();
  await screen.findByTestId('member-picked');
  expect(screen.queryByTestId('booking-member-dropped')).toBeNull();
});

it('keeps the week header and strip on screen while the next week loads', async () => {
  let release: (() => void) | null = null;
  mockApi.availability.mockImplementation((_b: string, _r: string, q: { from: string; to: string }) => {
    const result = avail(within_(q, [windowOn(addDays(todayLocal(), 1), 10, 12)]));
    if (q.from === rangeOf(weekOf(addDays(todayLocal(), 7))[0]!, weekOf(addDays(todayLocal(), 7))[6]!).from)
      return new Promise((res) => (release = () => res(result)));
    return Promise.resolve(result);
  });
  await renderScreen(<BookingForm />, meWith('trainer'));
  await pickMember();
  await fireEvent.press(await screen.findByTestId('week-header-next'));
  await waitFor(() => expect(release).not.toBeNull());
  expect(screen.getByTestId('week-header')).toBeTruthy();
  expect(screen.getByTestId(`week-day-${weekOf(addDays(todayLocal(), 7))[0]!.toString()}`)).toBeTruthy();
  await act(async () => {
    release!();
  });
});

it('a member row shows the couples count beside the workouts left', async () => {
  mockApi.members.mockResolvedValue(
    apptPage([
      memberRecord({
        id: M1,
        display_name: 'Dana',
        couple_id: 'c1',
        couples_credit: { available: 2, expired_unused: 0, override_consumptions: 0 },
      }),
    ]),
  );
  await renderScreen(<BookingForm />, meWith('trainer'));
  await screen.findByTestId(`member-${M1}`);
  expect(screen.getByText(he('appointments.workoutsLeft', { n: 3 }))).toBeTruthy();
  expect(screen.getByText(he('member.couplesLeft', { n: 2 }))).toBeTruthy();
});

describe('counselling (plan 21)', () => {
  const C2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const credit = (n: number, over: Record<string, unknown> = {}) => ({ available: n, expired_unused: 0, override_consumptions: 0, ...over });
  const staff = async (role: string) => {
    await asRole(role);
    mockApi.providers.mockResolvedValue([prov(CONSULTANT, 'Avi', 'consultant'), prov(C2, 'Rina', 'consultant'), prov(TRAINER_2, 'Gil', 'trainer')]);
    mockApi.myCard.mockResolvedValue(staffCard({ staff_id: role === 'consultant' ? CONSULTANT : OWN }));
  };
  const withMember = (over: Record<string, unknown>) =>
    mockApi.members.mockResolvedValue(apptPage([memberRecord({ id: M1, display_name: 'Dana', ...over })]));
  const bodyC = (provider: string) => ({ member_id: M1, provider_staff_id: provider, appointment_type_id: T_CONSULT, starts_at: at(10) });

  it('a consultant is offered the consultant meeting type', async () => {
    await staff('consultant');
    await renderScreen(<BookingForm />, meWith('consultant'));
    expect(await screen.findByTestId(`book-type-${T_CONSULT}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`book-type-${T_CONSULT}`));
    expect(await screen.findByTestId(`provider-${C2}`)).toBeTruthy();
  });

  it('choosing the counselling type preselects the assigned consultant', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: { staff_id: C2, display_name: 'Rina' }, counselling_credit: credit(3) });
    await renderScreen(<BookingForm />, meWith('receptionist'));
    await pickMember();
    await waitFor(() => expect(mockApi.availability.mock.calls.at(-1)![2].provider_staff_id).toBe(C2));
    expect(screen.getByTestId(`provider-${C2}`).props.accessibilityState?.selected).toBe(true);
  });

  it('no assigned consultant shows CONSULTANT_REQUIRED and a button that opens the consultant sheet', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: null, counselling_credit: credit(3) });
    await renderScreen(<BookingForm />, meWith('receptionist'));
    await pickMember();
    expect(await screen.findByText(errorMessage('CONSULTANT_REQUIRED', { lang: 'he', form: 'slash' }))).toBeTruthy();
    await fireEvent.press(screen.getByText(he('booking.chooseConsultant')));
    expect(await screen.findByTestId('consultant-sheet')).toBeTruthy();
  });

  it('another consultant: the warning window names both, and booking anyway resends with other_consultant_confirmed', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: { staff_id: C2, display_name: 'Rina' }, counselling_credit: credit(3) });
    mockApi.book
      .mockRejectedValueOnce(problem('CONSULTANT_CONFIRMATION_REQUIRED', { assignedConsultant: { staff_id: C2, display_name: 'Rina' } }))
      .mockResolvedValue({ id: 'new' });
    await renderScreen(<BookingForm />, meWith('receptionist'));
    await pickMember();
    await fireEvent.press(await screen.findByTestId(`provider-${CONSULTANT}`));
    await pickTime();
    await fireEvent.press(screen.getByTestId('book-open'));
    await fireEvent.press(screen.getByTestId('book-confirm'));
    const sheet = await screen.findByTestId('other-consultant-sheet');
    expect(within(sheet).getByText(he('booking.otherConsultantBody', { member: 'Dana', assigned: 'Rina', chosen: 'Avi' }))).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('other-consultant-confirm'));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
    expect(mockApi.book.mock.calls[0]![1]).toEqual(bodyC(CONSULTANT));
    expect(mockApi.book.mock.calls[1]![1]).toEqual({ ...bodyC(CONSULTANT), other_consultant_confirmed: true });
  });

  it('the back button of the warning window sends nothing more', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: { staff_id: C2, display_name: 'Rina' }, counselling_credit: credit(3) });
    mockApi.book.mockRejectedValueOnce(problem('CONSULTANT_CONFIRMATION_REQUIRED', { assignedConsultant: { staff_id: C2, display_name: 'Rina' } }));
    await renderScreen(<BookingForm />, meWith('receptionist'));
    await pickMember();
    await fireEvent.press(await screen.findByTestId(`provider-${CONSULTANT}`));
    await pickTime();
    await fireEvent.press(screen.getByTestId('book-open'));
    await fireEvent.press(screen.getByTestId('book-confirm'));
    await screen.findByTestId('other-consultant-sheet');
    await fireEvent.press(screen.getByTestId('other-consultant-back'));
    await waitFor(() => expect(screen.queryByTestId('other-consultant-sheet')).toBeNull());
    expect(mockApi.book).toHaveBeenCalledTimes(1);
  });

  it('shows the sessions left of the chosen kind', async () => {
    await staff('manager');
    withMember({
      assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' },
      counselling_credit: credit(2),
      credit: credit(5),
      assigned_trainer: { staff_id: TRAINER_2, display_name: 'Gil' },
    });
    await renderScreen(<BookingForm typeId={T_CONSULT} />, meWith('manager'));
    await pickMember();
    expect(await screen.findByTestId('book-sessions-left')).toHaveTextContent(he('member.counsellingLeft', { n: 2 }));
    await fireEvent.press(screen.getByTestId(`book-type-${T_PERSONAL}`));
    await waitFor(() => expect(screen.getByTestId('book-sessions-left')).toHaveTextContent(he('appointments.workoutsLeft', { n: 5 })));
  });

  const NO_COUNSELLING = 'לא נשארו פגישות ייעוץ בחבילה. אפשר להוסיף חבילה בכרטיס המנוי.';
  it('at zero a receptionist sees counselling copy before sending, not the workout copy', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' }, counselling_credit: credit(0) });
    await renderScreen(<BookingForm />, meWith('receptionist'));
    await pickMember();
    expect(await screen.findByTestId('book-no-credit')).toHaveTextContent(NO_COUNSELLING);
    expect(screen.queryByText(errorMessage('NO_CREDIT', { lang: 'he', form: 'slash' }))).toBeNull();
    expect(mockApi.book).not.toHaveBeenCalled();
  });

  it('a manager told NO_CREDIT for counselling reads counselling copy that does not send them to reception', async () => {
    await staff('manager');
    withMember({ assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' }, counselling_credit: credit(0) });
    mockApi.availability.mockResolvedValue(avail([], { eligibility: { bookable: false, reason_codes: ['NO_CREDIT'] } }));
    await renderScreen(<BookingForm typeId={T_CONSULT} />, meWith('manager'));
    await pickMember();
    expect(await screen.findByTestId('book-ineligible')).toHaveTextContent(NO_COUNSELLING);
    expect(screen.queryByText(/אימונים/)).toBeNull();
    expect(screen.queryByText(/לקבלה/)).toBeNull();
  });

  it('a booking refused with NO_CREDIT for counselling shows counselling copy, and the override reads counselling', async () => {
    await staff('manager');
    withMember({ assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' }, counselling_credit: credit(1) });
    mockApi.book.mockRejectedValueOnce(problem('NO_CREDIT'));
    await renderScreen(<BookingForm typeId={T_CONSULT} />, meWith('manager'));
    await pickMember();
    await pickTime();
    await fireEvent.press(screen.getByTestId('book-open'));
    await fireEvent.press(screen.getByTestId('book-confirm'));
    expect((await screen.findAllByText(NO_COUNSELLING)).length).toBeGreaterThan(0);
    expect(screen.getByTestId('override-open')).toHaveTextContent('לקבוע בלי ייעוץ מהחבילה');
    await fireEvent.press(screen.getByTestId('override-open'));
    expect(screen.getByText('הייעוץ לא יירשם בחבילה. צריך לכתוב סיבה.')).toBeTruthy();
    expect(screen.queryByText(he('appointments.overrideHelp'))).toBeNull();
  });

  it('an expired counselling package reads counselling copy', async () => {
    await staff('receptionist');
    withMember({ assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' }, counselling_credit: credit(1) });
    mockApi.availability.mockResolvedValue(avail([], { eligibility: { bookable: false, reason_codes: ['PACKAGE_EXPIRED'] } }));
    await renderScreen(<BookingForm typeId={T_CONSULT} />, meWith('receptionist'));
    await pickMember();
    expect(await screen.findByTestId('book-ineligible')).toHaveTextContent('תוקף חבילת הייעוץ פג, ולכן אי אפשר לקבוע פגישת ייעוץ חדשה.');
  });

  it('at zero a manager gets the override reason field in the confirm window', async () => {
    await staff('manager');
    withMember({ assigned_consultant: { staff_id: CONSULTANT, display_name: 'Avi' }, counselling_credit: credit(0) });
    mockApi.book.mockResolvedValue({ id: 'new' });
    await renderScreen(<BookingForm typeId={T_CONSULT} />, meWith('manager'));
    await pickMember();
    await pickTime();
    await fireEvent.press(screen.getByTestId('book-open'));
    expect(screen.queryByTestId('book-no-credit')).toBeNull();
    await fireEvent.press(await screen.findByTestId('override-open'));
    await fireEvent.changeText(screen.getByTestId('override-reason'), 'חבילה בדרך');
    await fireEvent.press(screen.getByTestId('override-confirm'));
    await waitFor(() => expect(mockApi.book).toHaveBeenCalled());
    expect(mockApi.book.mock.calls[0]![1]).toEqual({ ...bodyC(CONSULTANT), credit_override: { reason: 'חבילה בדרך' } });
  });
});
