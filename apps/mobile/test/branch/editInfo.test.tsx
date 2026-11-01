import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen } from '@testing-library/react-native';
import EditInfo from '../../src/app/(tabs)/branch/edit-info';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { branchInfo } from './fixtures';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);
jest.mock('../../src/media/ports', () => ({
  pickImage: jest.fn(),
  pickPdf: jest.fn(),
  resizeJpeg: jest.fn(),
  writeBase64Jpeg: jest.fn(),
  putFile: jest.fn(),
}));

const managerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager'] }],
};

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'manager');
  mockApi.publicBranch.mockResolvedValue(branchInfo());
  mockApi.saveBranchInfo.mockResolvedValue(branchInfo({ version: 2 }));
});

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};

it('save without a background change omits background_media_id', async () => {
  await renderScreen(<EditInfo />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('info-address-he'), 'רחוב חדש 2');
  await press('info-save');
  expect(mockApi.saveBranchInfo).toHaveBeenCalledTimes(1);
  const [branch, body, role] = mockApi.saveBranchInfo.mock.calls[0];
  expect([branch, role]).toEqual([PILOT_BRANCH, 'manager']);
  expect(body).toEqual({
    address_he: 'רחוב חדש 2',
    address_en: '1 Example St, Tel Aviv',
    reception_phone_e164: '+972500000001',
    customer_service_phone_e164: '+972500000002',
    whatsapp_phone_e164: '+972500000003',
    expected_version: 1,
  });
  expect('background_media_id' in body).toBe(false);
});

it('a missing WhatsApp phone blocks Save', async () => {
  await renderScreen(<EditInfo />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('info-phone-whatsapp'), '');
  expect(screen.getByTestId('info-save')).toBeDisabled();
  await fireEvent.changeText(screen.getByTestId('info-phone-whatsapp'), '12');
  await fireEvent(screen.getByTestId('info-phone-whatsapp'), 'blur');
  expect(screen.getByText(he('branchEdit.phoneInvalid'))).toBeTruthy();
  expect(screen.getByTestId('info-save')).toBeDisabled();
});

it('phone 050-1234567 normalises to +972501234567', async () => {
  await renderScreen(<EditInfo />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('info-phone-reception'), '050-1234567');
  await press('info-save');
  expect(mockApi.saveBranchInfo.mock.calls[0][1].reception_phone_e164).toBe('+972501234567');
});

it('a saved branch page opens the saved window', async () => {
  await renderScreen(<EditInfo />, managerMe);
  await fireEvent.changeText(await screen.findByTestId('info-address-he'), 'רחוב חדש 2');
  await press('info-save');
  await expectSuccess(he('feedback.saved'));
  expect(screen.queryByTestId('info-saved')).toBeNull();
});
