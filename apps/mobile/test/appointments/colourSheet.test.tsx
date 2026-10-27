import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { appt, memberWithId } from './fixtures';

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

const START = '2026-10-27T07:00:00Z';
const counselling = (over: Record<string, unknown> = {}) =>
  appt('a1', START, {
    provider: { staff_id: 's2', display_name: 'Dor', kind: 'consultant' },
    colour: { key: 'berry', source: 'default' },
    ...over,
  });

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'member');
  mockApi.appointment.mockResolvedValue(counselling());
  mockApi.setAppointmentColour.mockResolvedValue(undefined);
});

it('the detail shows the colour row with the current colour name', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  expect(await screen.findByText(he('colour.row'))).toBeTruthy();
  expect(screen.getByText(he('colour.name.berry'))).toBeTruthy();
  expect(he('colour.name.berry')).toBe('פטל');
  expect(screen.queryByTestId('colour-sheet')).toBeNull();
});

it('tapping the row opens a sheet of radios: default first, then six swatches, each at least 44 dp', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const sheet = await screen.findByTestId('colour-sheet');
  const radios = within(sheet).getAllByRole('radio');
  expect(radios.map((r) => r.props.accessibilityLabel)).toEqual([
    he('colour.default'),
    ...(['blue', 'teal', 'violet', 'orange', 'berry', 'graphite'] as const).map((k) => he(`colour.name.${k}`)),
  ]);
  for (const r of radios) {
    const flat = Object.assign({}, ...[r.props.style].flat(3).filter(Boolean));
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
  }
  // No override yet: the default is the checked choice.
  expect(radios[0].props.accessibilityState).toMatchObject({ checked: true });
  expect(radios[5].props.accessibilityState).toMatchObject({ checked: false });
});

it('an own override is the checked swatch', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'orange', source: 'appointment' } }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const radios = within(await screen.findByTestId('colour-sheet')).getAllByRole('radio');
  expect(radios[0].props.accessibilityState).toMatchObject({ checked: false });
  expect(radios[4].props.accessibilityLabel).toBe(he('colour.name.orange'));
  expect(radios[4].props.accessibilityState).toMatchObject({ checked: true });
});

it('picking orange saves, closes the sheet, refetches, and opens no feedback window', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const before = mockApi.appointment.mock.calls.length;
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'orange', source: 'appointment' } }));
  await fireEvent.press(within(await screen.findByTestId('colour-sheet')).getByLabelText(he('colour.name.orange')));
  await waitFor(() => expect(mockApi.setAppointmentColour).toHaveBeenCalledWith('a1', 'orange'));
  await waitFor(() => expect(screen.queryByTestId('colour-sheet')).toBeNull());
  await waitFor(() => expect(mockApi.appointment.mock.calls.length).toBeGreaterThan(before));
  await screen.findByText(he('colour.name.orange'));
  expect(screen.queryByTestId('feedback-window')).toBeNull();
  expect(screen.queryByTestId('feedback-sheet')).toBeNull();
});

it('"default" clears the override with null', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'orange', source: 'appointment' } }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  await fireEvent.press(within(await screen.findByTestId('colour-sheet')).getByLabelText(he('colour.default')));
  await waitFor(() => expect(mockApi.setAppointmentColour).toHaveBeenCalledWith('a1', null));
});
