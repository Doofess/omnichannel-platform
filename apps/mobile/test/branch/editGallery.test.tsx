import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen } from '@testing-library/react-native';
import EditGallery from '../../src/app/(tabs)/branch/edit-gallery';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { branchInfo, media } from './fixtures';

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
  mockApi.saveBranchGallery.mockResolvedValue(branchInfo({ version: 2 }));
});

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};

it('move later reorders media_ids', async () => {
  mockApi.publicBranch.mockResolvedValue(branchInfo());
  await renderScreen(<EditGallery />, managerMe);
  await screen.findByTestId('gallery-later-g-1');
  await press('gallery-later-g-1');
  await press('gallery-save');
  expect(mockApi.saveBranchGallery).toHaveBeenCalledTimes(1);
  expect(mockApi.saveBranchGallery.mock.calls[0][1]).toEqual({
    media_ids: ['g-2', 'g-1', 'g-3'],
    expected_version: 1,
  });
  await screen.findByTestId('success-modal');
  expect(screen.queryByTestId('gallery-saved')).toBeNull();
});

it('add is hidden at 8 photos', async () => {
  mockApi.publicBranch.mockResolvedValue(
    branchInfo({ gallery: Array.from({ length: 8 }, (_v, i) => media(`g-${i}`)) }),
  );
  await renderScreen(<EditGallery />, managerMe);
  await screen.findByTestId('gallery-later-g-0');
  expect(screen.queryByTestId('gallery-add')).toBeNull();
  expect(screen.getByText(he('gallery.full'))).toBeTruthy();
});

it('media_complete false makes the gallery read-only', async () => {
  mockApi.publicBranch.mockResolvedValue(branchInfo({ media_complete: false }));
  await renderScreen(<EditGallery />, managerMe);
  await screen.findByTestId('gallery-later-g-1');
  expect(screen.getByText(he('branch.mediaUnavailable'))).toBeTruthy();
  for (const id of ['gallery-add', 'gallery-later-g-1', 'gallery-earlier-g-2', 'gallery-remove-g-1', 'gallery-save']) {
    expect(screen.getByTestId(id)).toBeDisabled();
  }
  await press('gallery-save');
  expect(mockApi.saveBranchGallery).not.toHaveBeenCalled();
});
