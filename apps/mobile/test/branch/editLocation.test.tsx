import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, Linking, Platform } from 'react-native';
import EditLocation from '../../src/app/(tabs)/branch/edit-location';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { branchInfo } from './fixtures';

type Pin = { lat: number; lng: number };
const mockPin: { props: { value: Pin | null; onChange: (v: Pin) => void } | null } = { props: null };
const mockMaps = { available: true };

jest.mock('../../src/maps/PinPicker', () => {
  const { Text } = require('react-native');
  return {
    PinPicker: (props: { value: unknown }) => {
      mockPin.props = props as never;
      return <Text testID="pin-picker">{JSON.stringify(props.value)}</Text>;
    },
  };
});
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => ({
  ...require('../screens/mocks').envMock,
  mapsPickerAvailable: () => mockMaps.available,
}));

const managerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager'] }],
};
const originalOs = Platform.OS;

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'manager');
  mockMaps.available = true;
  mockPin.props = null;
  Platform.OS = 'ios';
  mockApi.publicBranch.mockResolvedValue(branchInfo());
  mockApi.saveBranchLocation.mockResolvedValue(branchInfo({ version: 2 }));
});
afterEach(() => {
  Platform.OS = originalOs;
  jest.restoreAllMocks();
});

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};

it('pasting a link moves the pin and fills lat/lng', async () => {
  await renderScreen(<EditLocation />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('loc-paste'), 'https://www.google.com/maps/@32.0718,34.7867,17z');
  expect(screen.getByTestId('loc-lat').props.value).toBe('32.0718');
  expect(screen.getByTestId('loc-lng').props.value).toBe('34.7867');
  expect(mockPin.props?.value).toEqual({ lat: 32.0718, lng: 34.7867 });
  await fireEvent.changeText(screen.getByTestId('loc-paste'), 'https://maps.app.goo.gl/abc');
  expect(screen.getByText(he('branch.location.shortLink'))).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('loc-paste'), 'hello');
  expect(screen.getByText(he('branch.location.unrecognised'))).toBeTruthy();
});

it('dragging updates lat/lng rounded to 6 decimals', async () => {
  await renderScreen(<EditLocation />, managerMe);
  await screen.findByTestId('pin-picker');
  await act(async () => mockPin.props!.onChange({ lat: 32.07181234567, lng: 34.78674999999 }));
  expect(screen.getByTestId('loc-lat').props.value).toBe('32.071812');
  expect(screen.getByTestId('loc-lng').props.value).toBe('34.78675');
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.071812, lng: 34.78675 },
    expected_version: 1,
  });
  await screen.findByTestId('success-modal');
  expect(screen.queryByTestId('loc-saved')).toBeNull();
});

const PLACE_LINK =
  "https://www.google.com/maps/place/Gold's+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374!16s%2Fg%2F11xf_m5btf";

it('a pasted place link sends google_place_id', async () => {
  await renderScreen(<EditLocation />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('loc-paste'), PLACE_LINK);
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.070745, lng: 34.785237, google_place_id: 'cid:12055265098142397743' },
    expected_version: 1,
  });
});

it('a map drag after a place paste clears google_place_id', async () => {
  await renderScreen(<EditLocation />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('loc-paste'), PLACE_LINK);
  await act(async () => mockPin.props!.onChange({ lat: 32.0718, lng: 34.7867 }));
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.0718, lng: 34.7867 },
    expected_version: 1,
  });
});

it('typing coordinates after a place paste clears google_place_id', async () => {
  await renderScreen(<EditLocation />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('loc-paste'), PLACE_LINK);
  await fireEvent.changeText(screen.getByTestId('loc-lat'), '32.0718');
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.0718, lng: 34.785237 },
    expected_version: 1,
  });
});

it('saving without an edit keeps the stored google_place_id, and Check in Maps uses it', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  mockApi.publicBranch.mockResolvedValue(
    branchInfo({ location: { lat: 32.0718, lng: 34.7867, google_place_id: 'cid:1' } }),
  );
  await renderScreen(<EditLocation />, managerMe);
  await screen.findByTestId('pin-picker');
  await press('loc-check');
  expect(open).toHaveBeenCalledWith('https://maps.google.com/?cid=1');
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.0718, lng: 34.7867, google_place_id: 'cid:1' },
    expected_version: 1,
  });
});

it('a map drag clears a stored google_place_id', async () => {
  mockApi.publicBranch.mockResolvedValue(
    branchInfo({ location: { lat: 32.0718, lng: 34.7867, google_place_id: 'cid:1' } }),
  );
  await renderScreen(<EditLocation />, managerMe);
  await screen.findByTestId('pin-picker');
  await act(async () => mockPin.props!.onChange({ lat: 32.1, lng: 34.8 }));
  await press('loc-save');
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({
    location: { lat: 32.1, lng: 34.8 },
    expected_version: 1,
  });
});

it('Check in Maps opens the Google URL', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderScreen(<EditLocation />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('loc-lat'), '32.0718');
  await fireEvent.changeText(screen.getByTestId('loc-lng'), '34.7867');
  await press('loc-check');
  expect(open).toHaveBeenCalledWith('https://www.google.com/maps/search/?api=1&query=32.0718,34.7867');
});

it('the picker is hidden on Android when there is no key', async () => {
  Platform.OS = 'android';
  mockMaps.available = false;
  await renderScreen(<EditLocation />, managerMe);
  await screen.findByTestId('loc-lat');
  expect(screen.queryByTestId('pin-picker')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('loc-paste'), '32.0718, 34.7867');
  expect(screen.getByTestId('loc-lat').props.value).toBe('32.0718');
});

it('Remove pin confirms, then sends null', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await renderScreen(<EditLocation />, managerMe);
  await screen.findByTestId('loc-remove');
  await press('loc-remove');
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][0]).toBe(he('branch.location.removeConfirm'));
  expect(mockApi.saveBranchLocation).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2]!;
  await act(async () => buttons[buttons.length - 1]!.onPress?.());
  expect(mockApi.saveBranchLocation.mock.calls[0][1]).toEqual({ location: null, expected_version: 1 });
});
