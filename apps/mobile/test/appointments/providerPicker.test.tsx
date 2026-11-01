import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppointmentType } from '@omni/api-contract';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { providerDefaultType, ProviderPicker, useProviderChoice } from '../../src/appointments/ProviderPicker';
import { renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { StyleSheet, Text } from 'react-native';
import { memberTrainerWithId } from './fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const type = (id: string, name: string, kind: string, over: Partial<AppointmentType> = {}): AppointmentType => ({
  id,
  branch_id: PILOT_BRANCH,
  kind,
  name_he: name,
  name_en: null,
  color: '#3B82F6',
  default_duration_minutes: 60,
  enabled: true,
  version: 1,
  ...over,
});

it('the default type is the first enabled non-couples type of the kind by Hebrew name', () => {
  const types = [
    type('c', 'ייעוץ', 'consultant_meeting'),
    type('t3', 'ת', 'trainer_session'),
    type('t2', 'ב', 'trainer_session'),
    type('t0', 'א', 'trainer_session', { enabled: false }),
    type('cp', 'א', 'couples_session'),
  ];
  expect(providerDefaultType(types, 'trainer')?.id).toBe('t2');
  expect(providerDefaultType(types, 'consultant')?.id).toBe('c');
  expect(providerDefaultType([], 'trainer')).toBeUndefined();
});

const provider = (id: string, name: string, kind: 'trainer' | 'consultant' = 'consultant') => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind, enabled: true }],
});

function Harness() {
  const c = useProviderChoice('manager', 'own');
  return (
    <>
      <Text testID="chosen">{c.providerId ?? 'none'}</Text>
      <ProviderPicker providers={c.providers} providerId={c.providerId} onChange={c.setProviderId} locked={c.locked} />
    </>
  );
}

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'manager');
  mockApi.providers.mockResolvedValue([provider('p1', 'Avi'), provider('own', 'Me', 'trainer'), provider('p3', 'Dov')]);
});

const managerMe = {
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: ['manager'] }],
};

it('picking a provider stores it under the role key', async () => {
  await renderScreen(<Harness />, managerMe);
  await waitFor(() => expect(screen.getByTestId('chosen').props.children).toBe('own'));
  await fireEvent.press(screen.getByTestId('provider-p3'));
  expect(screen.getByTestId('chosen').props.children).toBe('p3');
  await waitFor(() => expect(AsyncStorage.getItem('calendar-provider:manager')).resolves.toBe('p3'));
});

it('a locked picker renders nothing', async () => {
  await renderScreen(<ProviderPicker providers={[provider('p1', 'Avi')]} providerId="p1" onChange={jest.fn()} locked />, managerMe);
  expect(screen.queryByTestId('provider-picker')).toBeNull();
});

it('the chip row does not grow to fill the screen height', async () => {
  // Found on the Android walkthrough: a horizontal ScrollView is flexGrow 1 by default, so beside the timeline the chip row stretched into a tall block.
  await renderScreen(<ProviderPicker providers={[provider('p1', 'Avi')]} providerId="p1" onChange={jest.fn()} locked={false} />, managerMe);
  const style = StyleSheet.flatten(screen.getByTestId('provider-picker').props.style) ?? {};
  expect(style.flexGrow).toBe(0);
});
