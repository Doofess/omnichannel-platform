import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { StyleSheet } from 'react-native';
import { tokens } from '../../src/theme/tokens';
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
const english = { ...memberWithId, language: 'en' as const, form_of_address: 'prefer_not_to_say' };
// What the type of appointment a1 (t1, a consultant meeting) inherits when the viewer has set nothing for it.
const types = (colour: { key: string; source: string }) => ({
  types: [{ appointment_type_id: 't1', kind: 'consultant_meeting', name_he: 'ייעוץ', name_en: 'Counselling', colour }],
});
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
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
  mockApi.myColours.mockResolvedValue(types({ key: 'berry', source: 'default' }));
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
    he('colour.defaultNamed', { name: he('colour.name.berry') }),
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
  await fireEvent.press(await within(await screen.findByTestId('colour-sheet')).findByLabelText(he('colour.defaultNamed', { name: he('colour.name.berry') })));
  await waitFor(() => expect(mockApi.setAppointmentColour).toHaveBeenCalledWith('a1', null));
});

it('the default choice says what it inherits and draws that swatch (the kind default)', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  await screen.findByTestId('colour-sheet');
  expect(he('colour.defaultNamed', { name: 'פטל' })).toBe('ברירת מחדל (פטל)');
  expect(screen.getByText(`✓ ${he('colour.defaultNamed', { name: 'פטל' })}`)).toBeTruthy();
  expect(flat('colour-default-dot').backgroundColor).toBe(tokens.light.palette.berry);
});

it('a type colour is what the default inherits when the appointment shows it', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'violet', source: 'type' } }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const radios = within(await screen.findByTestId('colour-sheet')).getAllByRole('radio');
  expect(radios[0].props.accessibilityLabel).toBe('ברירת מחדל (סגול)');
  expect(radios[0].props.accessibilityState).toMatchObject({ checked: true });
  expect(flat('colour-default-dot').backgroundColor).toBe(tokens.light.palette.violet);
});

it('with an own colour the default inherits the type colour from the cached list', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'orange', source: 'appointment' } }));
  mockApi.myColours.mockResolvedValue(types({ key: 'teal', source: 'type' }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  await waitFor(() =>
    expect(within(screen.getByTestId('colour-sheet')).getAllByRole('radio')[0].props.accessibilityLabel).toBe('ברירת מחדל (טורקיז)'),
  );
  expect(flat('colour-default-dot').backgroundColor).toBe(tokens.light.palette.teal);
});

it('English says "Default (Violet)"', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ colour: { key: 'violet', source: 'type' } }));
  await renderScreen(<AppointmentDetail id="a1" />, english);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const radios = within(await screen.findByTestId('colour-sheet')).getAllByRole('radio');
  expect(radios[0].props.accessibilityLabel).toBe('Default (Violet)');
});

it('the choices are one radio group', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  const group = within(await screen.findByTestId('colour-sheet')).getByTestId('colour-choices');
  expect(group.props.accessibilityRole).toBe('radiogroup');
  expect(within(group).getAllByRole('radio')).toHaveLength(7);
});

it('each swatch stacks its name under the dot, so a long English name never reaches the next cell', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, english);
  await fireEvent.press(await screen.findByTestId('colour-open'));
  await screen.findByTestId('colour-sheet');
  for (const key of ['blue', 'teal', 'violet', 'orange', 'berry', 'graphite']) {
    expect(flat(`colour-${key}`).flexDirection).toBe('column');
  }
});

it('a cancelled appointment has no colour row', async () => {
  mockApi.appointment.mockResolvedValue(counselling({ status: 'cancelled' }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  await screen.findByTestId('appt-cancelled');
  expect(screen.queryByTestId('colour-open')).toBeNull();
  expect(screen.queryByText(he('colour.row'))).toBeNull();
});
