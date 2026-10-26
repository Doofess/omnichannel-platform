import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { useRangeAppointments } from '../../src/calendar/useRangeAppointments';
import { apptKeys } from '../../src/appointments/queries';
import { renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, memberTrainerWithId, memberWithId } from '../appointments/fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const range = { from: '2026-11-01T00:00:00Z', to: '2026-11-08T00:00:00Z', key: '2026-11-01' };

function Probe({ providerId }: { providerId: string | null }) {
  const q = useRangeAppointments(range, providerId);
  return <Text testID="n">{q.data ? String(q.data.length) : 'none'}</Text>;
}

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  mockApi.calendar.mockResolvedValue([appt('a1', '2026-11-03T07:00:00Z')]);
  mockApi.appointmentsInRange.mockResolvedValue([appt('a1', '2026-11-03T07:00:00Z'), appt('a2', '2026-11-04T07:00:00Z')]);
});

it('a member reads their own confirmed appointments in the range', async () => {
  await renderScreen(<Probe providerId={null} />, memberWithId);
  await waitFor(() => expect(screen.getByTestId('n').props.children).toBe('2'));
  expect(mockApi.appointmentsInRange).toHaveBeenCalledWith(PILOT_BRANCH, 'member', { from: range.from, to: range.to });
  expect(mockApi.calendar).not.toHaveBeenCalled();
});

it('staff read the chosen provider with the calendar, and wait for a provider', async () => {
  await AsyncStorage.setItem('acting-role', 'manager');
  const me = { ...memberTrainerWithId, branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: ['manager'] }] };
  await renderScreen(<Probe providerId={null} />, me);
  await screen.findByTestId('n');
  expect(mockApi.calendar).not.toHaveBeenCalled();
  await renderScreen(<Probe providerId="s1" />, me);
  expect((await screen.findAllByText('1')).length).toBeGreaterThan(0);
  expect(mockApi.calendar).toHaveBeenCalledWith(PILOT_BRANCH, 'manager', { from: range.from, to: range.to, provider_staff_id: 's1' });
});

it('the range key sits under the calendar prefix', () => {
  expect(apptKeys.range('b', 'manager', 's1', 'f', 't').slice(0, 2)).toEqual(['calendar', 'range']);
});
