import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import Home from '../../src/app/(tabs)/home';
import { staffCard } from '../cards/fixtures';
import { appt, apptPage, memberRecord, memberTrainerWithId, memberWithId } from '../appointments/fixtures';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';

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

const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const withRoles = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});

beforeEach(() => {
  resetMocks();
  mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-12-01T07:00:00Z', { provider: { staff_id: 's1', display_name: 'Noa', kind: 'trainer' } })]));
  mockApi.member.mockResolvedValue(memberRecord({ credit: { available: 4, expired_unused: 0, override_consumptions: 0 } }));
});

it('member home shows the next appointment and workouts left', async () => {
  await asRole('member');
  await renderScreen(<Home />, memberWithId);
  const card = await screen.findByTestId('next-appointment');
  expect(card).toBeTruthy();
  expect(screen.getByText(/Noa/)).toBeTruthy();
  await screen.findByText(he('appointments.workoutsLeft', { n: 4 }));
  expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'member', { view: 'upcoming', limit: 1 });
  expect(screen.queryByTestId('home-placeholder')).toBeNull();
});

// Home is another tab: without the anchor the Appointments stack would hold the detail alone and lose its list.
it('the next appointment opens with the appointments list beneath it', async () => {
  await asRole('member');
  await renderScreen(<Home />, memberWithId);
  await fireEvent.press(await screen.findByTestId('next-appointment'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/a1', { withAnchor: true });
});

it('trainer home asks for own upcoming with limit 1', async () => {
  await asRole('trainer');
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: 's1' }));
  await renderScreen(<Home />, withRoles('trainer'));
  await screen.findByTestId('next-appointment');
  expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'trainer', {
    view: 'upcoming',
    provider_staff_id: 's1',
    limit: 1,
  });
  // A staff viewer sees the member, not the provider.
  expect(screen.getByText(/Dana/)).toBeTruthy();
});

it('manager home keeps the desk link and has no next card', async () => {
  await asRole('manager');
  await renderScreen(<Home />, withRoles('manager'));
  await screen.findByTestId('desk-approvals-link');
  expect(screen.queryByTestId('next-appointment')).toBeNull();
  await waitFor(() => expect(mockApi.appointments).not.toHaveBeenCalled());
});

it('a linked member also sees the couples workouts left', async () => {
  await asRole('member');
  mockApi.member.mockResolvedValue(
    memberRecord({
      credit: { available: 4, expired_unused: 0, override_consumptions: 0 },
      couples_credit: { available: 2, expired_unused: 0, override_consumptions: 0 },
      couple_id: 'c1',
    }),
  );
  await renderScreen(<Home />, memberWithId);
  await screen.findByText(he('appointments.workoutsLeft', { n: 4 }));
  expect(await screen.findByText(he('member.couplesLeft', { n: 2 }))).toBeTruthy();
});
