import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import AppointmentsTab from '../../src/app/(tabs)/appointments/index';
import { useActingRole } from '../../src/session/SessionProvider';
import { renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { apptPage, memberRecord, memberTrainerWithId } from './fixtures';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

function Switch() {
  const { setRole } = useActingRole();
  return (
    <Pressable testID="to-trainer" onPress={() => void setRole('trainer')}>
      <Text>x</Text>
    </Pressable>
  );
}

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'member');
  mockApi.publicBranch.mockResolvedValue({ whatsapp_url: null });
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.calendar.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue(null);
  mockApi.providers.mockResolvedValue([]);
  mockApi.appointmentTypes.mockResolvedValue([]);
});

it('tab shows the staff screen for a trainer and never calls calendar as member', async () => {
  await renderScreen(
    <>
      <Switch />
      <AppointmentsTab />
    </>,
    memberTrainerWithId,
  );
  await screen.findByTestId('book-self');
  expect(screen.queryByTestId('staff-calendar')).toBeNull();
  await fireEvent.press(screen.getByTestId('to-trainer'));
  await waitFor(() => expect(screen.getByTestId('staff-calendar')).toBeTruthy());
  expect(screen.queryByTestId('book-self')).toBeNull();
  for (const call of mockApi.calendar.mock.calls) expect(call[1]).toBe('trainer');
  for (const call of mockApi.appointments.mock.calls) expect(call[1]).toBe('member');
});
