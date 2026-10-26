import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import MemberAppointments from '../../src/appointments/MemberAppointments';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, apptPage, MEMBER_ID, memberRecord, memberWithId } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  mockApi.publicBranch.mockResolvedValue({ whatsapp_url: 'https://wa.me/972500000000' });
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
});

it('member sees upcoming rows grouped by day, newest-first in history', async () => {
  mockApi.appointments.mockImplementation(async (_b: string, _r: string, q: { view: string }) =>
    q.view === 'history'
      ? apptPage([appt('h2', '2026-10-20T07:00:00Z', { history: true }), appt('h1', '2026-10-19T07:00:00Z', { history: true })])
      : apptPage([appt('a1', '2026-10-27T07:00:00Z'), appt('a2', '2026-10-27T09:00:00Z'), appt('a3', '2026-10-28T07:00:00Z')]),
  );
  await renderScreen(<MemberAppointments />, memberWithId);
  await screen.findByTestId('appt-row-a1');
  expect(screen.getAllByTestId(/^day-header-/)).toHaveLength(2);
  expect(screen.getByText(/יום שלישי,.*27.*באוקטובר/)).toBeTruthy();
  expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'member', { view: 'upcoming', limit: 50 });
  await fireEvent.press(screen.getByTestId('appt-view-history'));
  await screen.findByTestId('appt-row-h2');
  expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'member', { view: 'history', limit: 50 });
  expect(screen.getAllByTestId(/^appt-row-/).map((n) => n.props.testID)).toEqual(['appt-row-h2', 'appt-row-h1']);
  expect(screen.getAllByText(he('appointments.historyTag')).length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByTestId('appt-row-h2'));
  expect(mockPush).toHaveBeenCalledWith('/appointments/h2');
});

it('member header shows workouts left and the book button', async () => {
  await renderScreen(<MemberAppointments />, memberWithId);
  expect(await screen.findByText('אימונים שנותרו: 3')).toBeTruthy();
  expect(mockApi.member).toHaveBeenCalledWith(PILOT_BRANCH, MEMBER_ID, 'member');
  const book = await screen.findByTestId('book-self');
  expect(screen.getByText('קביעת תור עם Noa')).toBeTruthy();
  await fireEvent.press(book);
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/book-self');
});

it('a linked member also sees the couples workouts left', async () => {
  mockApi.member.mockResolvedValue(
    memberRecord({ couple_id: 'cp1', couples_credit: { available: 2, expired_unused: 0, override_consumptions: 0 } }),
  );
  await renderScreen(<MemberAppointments />, memberWithId);
  expect(await screen.findByText('אימונים שנותרו: 3')).toBeTruthy();
  expect(screen.getByText('אימונים זוגיים שנותרו: 2')).toBeTruthy();
});

it('an unlinked member sees no couples count', async () => {
  await renderScreen(<MemberAppointments />, memberWithId);
  await screen.findByText('אימונים שנותרו: 3');
  expect(screen.queryByText(/זוגיים/)).toBeNull();
});

it('inactive member sees the rejoin banner and no book button', async () => {
  mockApi.member.mockResolvedValue(memberRecord({ bookable: false, active: false }));
  await renderScreen(<MemberAppointments />, memberWithId);
  expect(await screen.findByText(he('appointments.rejoin'))).toBeTruthy();
  expect(screen.queryByTestId('book-self')).toBeNull();
});

it('member without a trainer sees the no-trainer note and no book button', async () => {
  mockApi.member.mockResolvedValue(memberRecord({ assigned_trainer: null }));
  await renderScreen(<MemberAppointments />, memberWithId);
  expect(await screen.findByText(he('appointments.noTrainer'))).toBeTruthy();
  expect(screen.queryByTestId('book-self')).toBeNull();
});

it('cancelled row shows the word בוטל', async () => {
  mockApi.appointments.mockResolvedValue(apptPage([appt('c1', '2026-10-27T07:00:00Z', { status: 'cancelled' })]));
  await renderScreen(<MemberAppointments />, memberWithId);
  await screen.findByTestId('appt-row-c1');
  expect(screen.getByText('בוטל')).toBeTruthy();
});

it('load more follows the cursor', async () => {
  mockApi.appointments
    .mockResolvedValueOnce(apptPage([appt('p1', '2026-10-27T07:00:00Z')], 'cur-1'))
    .mockResolvedValueOnce(apptPage([appt('p2', '2026-10-28T07:00:00Z')]));
  await renderScreen(<MemberAppointments />, memberWithId);
  await fireEvent.press(await screen.findByTestId('appt-load-more'));
  await waitFor(() => expect(screen.getByTestId('appt-row-p2')).toBeTruthy());
  expect(mockApi.appointments).toHaveBeenLastCalledWith(PILOT_BRANCH, 'member', {
    view: 'upcoming',
    limit: 50,
    cursor: 'cur-1',
  });
});
