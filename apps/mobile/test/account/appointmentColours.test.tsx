import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import Account from '../../src/app/(tabs)/account';
import { AppointmentColours } from '../../src/account/AppointmentColours';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';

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

const PT = '33333333-3333-4333-8333-333333333333';
const CONS = '44444444-4444-4444-8444-444444444444';
const mine = (ptKey: string, source: string) => ({
  types: [
    { appointment_type_id: PT, kind: 'personal_training', name_he: 'אימון אישי', name_en: 'Personal training', colour: { key: ptKey, source } },
    { appointment_type_id: CONS, kind: 'counselling', name_he: 'ייעוץ', name_en: 'Counselling', colour: { key: 'berry', source: 'default' } },
  ],
});

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  mockApi.myColours.mockResolvedValue(mine('blue', 'default'));
  mockApi.setTypeColour.mockResolvedValue(undefined);
});

it('Account has an appointment-colours row that opens the screen', async () => {
  await renderScreen(<Account />, memberMe);
  const row = await screen.findByText(he('colours.title'));
  expect(he('colours.title')).toBe('צבעי תורים');
  await fireEvent.press(row);
  expect(mockPush).toHaveBeenCalledWith('/colours');
});

it('the screen lists the types with their colour names and the privacy hint', async () => {
  await renderScreen(<AppointmentColours />, memberMe);
  expect(await screen.findByText('אימון אישי')).toBeTruthy();
  expect(screen.getByText('ייעוץ')).toBeTruthy();
  expect(screen.getByText(he('colours.hint'))).toBeTruthy();
  expect(he('colours.hint')).toBe('הצבעים נראים רק לך.');
  expect(screen.getByText(he('colour.name.blue'))).toBeTruthy();
  expect(screen.getByText(he('colour.name.berry'))).toBeTruthy();
});

it('picking violet for personal training saves for that type and refetches', async () => {
  await renderScreen(<AppointmentColours />, memberMe);
  await fireEvent.press(await screen.findByTestId(`type-colour-${PT}`));
  const before = mockApi.myColours.mock.calls.length;
  mockApi.myColours.mockResolvedValue(mine('violet', 'type'));
  await fireEvent.press(within(await screen.findByTestId('colour-sheet')).getByLabelText(he('colour.name.violet')));
  await waitFor(() => expect(mockApi.setTypeColour).toHaveBeenCalledWith(PT, 'violet'));
  await waitFor(() => expect(mockApi.myColours.mock.calls.length).toBeGreaterThan(before));
  await waitFor(() => expect(screen.queryByTestId('colour-sheet')).toBeNull());
  await screen.findByText(he('colour.name.violet'));
});

it('"default" clears the type colour with null', async () => {
  mockApi.myColours.mockResolvedValue(mine('violet', 'type'));
  await renderScreen(<AppointmentColours />, memberMe);
  await fireEvent.press(await screen.findByTestId(`type-colour-${PT}`));
  await fireEvent.press(within(await screen.findByTestId('colour-sheet')).getByLabelText(he('colour.default')));
  await waitFor(() => expect(mockApi.setTypeColour).toHaveBeenCalledWith(PT, null));
});
