import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import AppointmentsTab from '../../src/app/(tabs)/appointments/index';
import { BookingForm } from '../../src/appointments/BookingForm';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { MemberPage } from '../../src/members/MemberPage';
import { inheritedColor } from '../inheritedColor';
import { he, isolated, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { staffCard } from '../cards/fixtures';
import { appt, apptPage, MEMBER_ID, memberRecord, memberTrainerWithId, memberWithId } from '../appointments/fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const asStaff = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});
const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  await asRole('manager');
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: 's9' }));
  mockApi.calendar.mockResolvedValue([]);
  mockApi.appointmentTypes.mockResolvedValue([]);
});

it('the phone number carries the theme text colour (black text vanished on the dark theme)', async () => {
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  const phone = await screen.findByText(isolated('+972500000001'));
  expect(inheritedColor(phone as never)).toBeDefined();
});

it('manager sees the sections in order', async () => {
  mockApi.member.mockResolvedValue(
    memberRecord({
      couples_credit: { available: 2, expired_unused: 0, override_consumptions: 0 },
      couple_id: 'c1',
      partner: { member_id: 'm2', display_name: 'Eli' },
    }),
  );
  mockApi.standingSeries.mockResolvedValue([]);
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('section-state');
  await screen.findByTestId('section-upcoming');
  expect(screen.getAllByTestId(/^section-/).map((n) => n.props.testID)).toEqual([
    'section-state',
    'section-credit',
    'section-trainer',
    'section-partner',
    'section-standing',
    'section-upcoming',
  ]);
  expect(mockApi.member).toHaveBeenCalledWith(PILOT_BRANCH, MEMBER_ID, 'manager');
  expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'manager', {
    member_id: MEMBER_ID,
    view: 'upcoming',
    limit: 20,
  });
  expect(screen.getByText('Dana')).toBeTruthy();
  expect(await screen.findByTestId('package-block-personal')).toBeTruthy();
  expect(screen.getByText(he('packages.left', { n: 3 }))).toBeTruthy();
  expect(screen.getByText(he('packages.left', { n: 2 }))).toBeTruthy();
  expect(screen.getByTestId('package-block-couples')).toBeTruthy();
});

it('shows לא פעיל for an inactive member, and the couples count only when set', async () => {
  mockApi.member.mockResolvedValue(memberRecord({ active: false, bookable: false }));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  expect(await screen.findByText(he('appointments.memberInactive'))).toBeTruthy();
  expect(screen.queryByText(/זוגיים/)).toBeNull();
});

it('an active member is not labelled inactive', async () => {
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('section-state');
  expect(screen.queryByText(he('appointments.memberInactive'))).toBeNull();
});

it('upcoming rows sit under a dated heading', async () => {
  mockApi.appointments.mockResolvedValue(
    apptPage([appt('a1', '2026-11-03T07:00:00Z'), appt('a2', '2026-11-03T09:00:00Z'), appt('a3', '2026-11-05T07:00:00Z')]),
  );
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('appt-row-a1');
  expect(screen.getAllByTestId(/^day-header-/)).toHaveLength(2);
  expect(screen.getByText(/יום שלישי,.*3.*בנובמבר/)).toBeTruthy();
});

it('upcoming rows open the appointment and the book button preselects the member', async () => {
  mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-10-27T07:00:00Z')]));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await fireEvent.press(await screen.findByTestId('appt-row-a1'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/a1');
  await fireEvent.press(screen.getByTestId('member-book'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(tabs)/appointments/book', params: { memberId: MEMBER_ID } });
});

it('the calendar header has the members button for staff, and the member tab has none', async () => {
  await asRole('trainer');
  await renderScreen(<AppointmentsTab />, asStaff('trainer'));
  await fireEvent.press(await screen.findByTestId('members-open'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/members');
  expect(screen.getByText(he('members.title'))).toBeTruthy();
});

it('the member tab has no members button', async () => {
  await asRole('member');
  mockApi.publicBranch.mockResolvedValue({ whatsapp_url: null });
  await renderScreen(<AppointmentsTab />, memberWithId);
  await screen.findByTestId('book-self');
  expect(screen.queryByTestId('members-open')).toBeNull();
});

it('on a staff detail the member name opens the member page; a member sees plain text', async () => {
  await asRole('trainer');
  mockApi.appointment.mockResolvedValue(
    appt('a1', '2026-10-27T07:00:00Z', { couple_id: 'c1', partner_member_id: 'm2', partner_display_name: 'Eli' }),
  );
  await renderScreen(<AppointmentDetail id="a1" />, asStaff('trainer'));
  await fireEvent.press(await screen.findByTestId('appt-member-link'));
  expect(mockPush).toHaveBeenCalledWith(`/(tabs)/appointments/member/${MEMBER_ID}`);
  await fireEvent.press(screen.getByTestId('appt-partner-link'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/member/m2');
});

it('a member detail has no member link', async () => {
  await asRole('member');
  mockApi.appointment.mockResolvedValue(appt('a1', '2026-10-27T07:00:00Z'));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await screen.findByText(/Noa/);
  expect(screen.queryByTestId('appt-member-link')).toBeNull();
});

it('the member list tolerates a missing credit (receptionist view)', async () => {
  await asRole('receptionist');
  mockApi.member.mockResolvedValue(memberRecord({ credit: null }));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('receptionist'));
  await screen.findByTestId('section-state');
  await waitFor(() => expect(screen.queryByText(/אימונים שנותרו/)).toBeNull());
});

it('the booking form preselects the member from the member page', async () => {
  await asRole('trainer');
  const T = '44444444-4444-4444-8444-444444444444';
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: 's1' }));
  mockApi.appointmentTypes.mockResolvedValue([
    {
      id: T,
      branch_id: PILOT_BRANCH,
      kind: 'trainer_session',
      name_he: 'x',
      name_en: null,
      color: '#3B82F6',
      default_duration_minutes: 60,
      enabled: true,
      version: 1,
    },
  ]);
  mockApi.members.mockResolvedValue(apptPage([memberRecord()]));
  mockApi.availability.mockResolvedValue({ free_windows: [], eligibility: { bookable: true, reason_codes: [] } });
  await renderScreen(<BookingForm memberId={MEMBER_ID} />, asStaff('trainer'));
  await screen.findByTestId('member-picked');
  expect(screen.queryByTestId('member-search')).toBeNull();
  expect(mockApi.member).toHaveBeenCalledWith(PILOT_BRANCH, MEMBER_ID, 'trainer');
});

const trainerOf = (id: string, name: string) => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind: 'trainer', enabled: true }],
});

it("booking from the member page presets the member's assigned trainer, not the first provider", async () => {
  await asRole('manager');
  const T = '44444444-4444-4444-8444-444444444444';
  mockApi.providers.mockResolvedValue([trainerOf('s1', 'Noa'), trainerOf('s2', 'Ron')]);
  mockApi.member.mockResolvedValue(memberRecord({ assigned_trainer: { staff_id: 's2', display_name: 'Ron' } }));
  mockApi.appointmentTypes.mockResolvedValue([
    {
      id: T,
      branch_id: PILOT_BRANCH,
      kind: 'trainer_session',
      name_he: 'x',
      name_en: null,
      color: '#3B82F6',
      default_duration_minutes: 60,
      enabled: true,
      version: 1,
    },
  ]);
  mockApi.members.mockResolvedValue(apptPage([memberRecord()]));
  mockApi.availability.mockResolvedValue({ free_windows: [], eligibility: { bookable: true, reason_codes: [] } });
  await renderScreen(<BookingForm memberId={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('member-picked');
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalled());
  for (const c of mockApi.availability.mock.calls) expect(c[2]).toHaveProperty('provider_staff_id', 's2');
});

it("a trainer sees no book button on another trainer's trainee", async () => {
  await asRole('trainer');
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: 's9' }));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
  await screen.findByTestId('section-state');
  await waitFor(() => expect(mockApi.myCard).toHaveBeenCalled());
  expect(screen.queryByTestId('member-book')).toBeNull();
});

it("a trainer sees the book button on their own trainee", async () => {
  await asRole('trainer');
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: 's1' }));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
  expect(await screen.findByTestId('member-book')).toBeTruthy();
});

it('the membership expiry reads as words, not YYYY-MM-DD', async () => {
  mockApi.member.mockResolvedValue(memberRecord({ membership_expires_on: '2026-11-03' }));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('section-state');
  expect(screen.getByText(new RegExp('\u20663\u2069 בנובמבר \u20662026\u2069'))).toBeTruthy();
  expect(screen.queryByText(new RegExp('2026-11-03'))).toBeNull();
});

it('an inactive member gets no add-standing button', async () => {
  mockApi.member.mockResolvedValue(memberRecord({ active: false, bookable: false }));
  mockApi.standingSeries.mockResolvedValue([]);
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  await screen.findByTestId('section-standing');
  expect(screen.queryByTestId('standing-add')).toBeNull();
});

it('F7: no partner is said without slash forms', async () => {
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  const line = await screen.findByText(he('member.noPartner'));
  expect(line).toBeTruthy();
  expect(he('member.noPartner')).not.toContain('/');
});

it('F10: upcoming rows name the provider, not the member the page is about', async () => {
  mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-11-03T07:00:00Z')]));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  const row = await screen.findByTestId('appt-row-a1');
  expect(within(row).getByText('Noa')).toBeTruthy();
  expect(within(row).queryByText('Dana')).toBeNull();
});
