import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import CardEditRoute from '../../src/app/(tabs)/branch/card-edit/[staffId]';
import { CardEditor } from '../../src/cards/CardEditor';
import * as ports from '../../src/media/ports';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe, memberTrainerMe } from '../tabs/fixtures';
import { staffCard } from './fixtures';
import { inheritedColor } from '../inheritedColor';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ staffId: 's1' }),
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
jest.mock('../../src/pdf/PdfEngine', () => ({ PdfEngine: () => null }));
jest.mock('../../src/pdf/usePdfPreview', () => ({ usePdfPreview: () => ({ render: jest.fn() }) }));

const managerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager'] }],
};
const pickImage = ports.pickImage as jest.Mock;
const resizeJpeg = ports.resizeJpeg as jest.Mock;
const putFile = ports.putFile as jest.Mock;
const jpeg = { uri: 'file:///out.jpg', mimeType: 'image/jpeg' as const, byteSize: 1000 };

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
  for (const fn of [pickImage, resizeJpeg, putFile]) fn.mockReset();
});

const ownerCard = (over = {}) => staffCard({ phone_visible: false, ...over });
const typeBio = (text: string) => fireEvent.changeText(screen.getByTestId('bio-input'), text);
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};

it('owner saves bio with expected_version and no reason', async () => {
  mockApi.saveCard.mockResolvedValue(staffCard({ bio: 'חדש', version: 3 }));
  await renderScreen(<CardEditor card={ownerCard()} mode="owner" />, memberTrainerMe);
  expect(screen.queryByTestId('reason-input')).toBeNull();
  await typeBio('חדש');
  await press('card-save');
  expect(mockApi.saveCard).toHaveBeenCalledTimes(1);
  const [branch, staff, body, role] = mockApi.saveCard.mock.calls[0];
  expect([branch, staff, role]).toEqual([PILOT_BRANCH, 's1', 'trainer']);
  expect(body).toEqual({ bio: 'חדש', expected_version: 2 });
  expect(inheritedColor(screen.getByText(/\/1000/))).toBeDefined();
});

const asManager = () => AsyncStorage.setItem('acting-role', 'manager');

it('manager on another card: Save stays active and a tap without a reason explains it and sends nothing', async () => {
  await asManager();
  mockApi.saveCard.mockResolvedValue(staffCard({ bio: 'חדש', version: 3 }));
  await renderScreen(<CardEditor card={ownerCard()} mode="manager" />, managerMe);
  await typeBio('חדש');
  expect(screen.getByTestId('card-save')).toBeEnabled();
  await press('card-save');
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(mockApi.saveCard).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('reason-input'), 'תיקון שגיאת כתיב');
  expect(screen.queryByText(he('common.reasonRequired'))).toBeNull();
  await press('card-save');
  expect(mockApi.saveCard.mock.calls[0][2]).toEqual({
    bio: 'חדש',
    expected_version: 2,
    reason: 'תיקון שגיאת כתיב',
  });
});

it('manager sees the phone switch only when on and can only turn it off', async () => {
  await asManager();
  mockApi.saveCard.mockResolvedValue(staffCard({ version: 3 }));
  const off = await renderScreen(<CardEditor card={ownerCard({ phone_visible: false })} mode="manager" />, managerMe);
  expect(screen.queryByTestId('phone-switch')).toBeNull();
  await off.unmount();

  await renderScreen(<CardEditor card={ownerCard({ phone_visible: true })} mode="manager" />, managerMe);
  const sw = screen.getByTestId('phone-switch');
  expect(sw.props.value).toBe(true);
  await fireEvent(sw, 'valueChange', false);
  expect(screen.getByTestId('phone-switch').props.value).toBe(false);
  // Turned off, it cannot be turned back on by a manager.
  expect(screen.getByTestId('phone-switch').props.disabled).toBe(true);
  await fireEvent.changeText(screen.getByTestId('reason-input'), 'בקשת המאמן');
  await press('card-save');
  expect(mockApi.saveCard.mock.calls[0][2]).toEqual({
    phone_visible: false,
    expected_version: 2,
    reason: 'בקשת המאמן',
  });
});

it('invalid instagram url shows cardEdit.linkInvalid on blur and blocks Save', async () => {
  await renderScreen(<CardEditor card={ownerCard()} mode="owner" />, memberTrainerMe);
  const field = screen.getByTestId('link-instagram');
  await fireEvent.changeText(field, 'https://evil.example.com/x');
  expect(screen.queryByText(he('cardEdit.linkInvalid'))).toBeNull();
  await fireEvent(field, 'blur');
  expect(screen.getByText(he('cardEdit.linkInvalid'))).toBeTruthy();
  expect(screen.getByTestId('card-save')).toBeDisabled();
  await fireEvent.changeText(field, 'https://www.instagram.com/avi');
  await fireEvent(field, 'blur');
  expect(screen.queryByText(he('cardEdit.linkInvalid'))).toBeNull();
  expect(screen.getByTestId('card-save')).toBeEnabled();
});

it('server LINK_INVALID on social_links.2.url marks the third row', async () => {
  const links = [
    { platform: 'instagram', url: 'https://www.instagram.com/a' },
    { platform: 'facebook', url: 'https://www.facebook.com/a' },
    { platform: 'tiktok', url: 'https://www.tiktok.com/@a' },
  ];
  mockApi.saveCard.mockRejectedValue(
    new ApiProblem({
      status: 422,
      code: 'LINK_INVALID',
      message: 'x',
      fieldErrors: [{ field: 'social_links.2.url', message: 'bad' }],
    }),
  );
  await renderScreen(<CardEditor card={ownerCard({ social_links: links })} mode="owner" />, memberTrainerMe);
  await typeBio('שינוי');
  await press('card-save');
  const text = errorMessage('LINK_INVALID', { lang: 'he', form: 'slash' });
  await waitFor(() => expect(screen.getAllByText(text)).toHaveLength(1));
  expect(screen.getByTestId('link-tiktok-error')).toBeTruthy();
  expect(screen.queryByTestId('link-instagram-error')).toBeNull();
  expect(screen.queryByTestId('link-facebook-error')).toBeNull();
});

it('photo upload failure shows media.uploadFailed, keeps the typed bio, and sends no saveCard with a media id', async () => {
  pickImage.mockResolvedValue({ uri: 'file:///in.jpg', mimeType: 'image/jpeg', byteSize: 5000 });
  resizeJpeg.mockResolvedValue(jpeg);
  putFile.mockResolvedValueOnce(500).mockResolvedValueOnce(200);
  mockApi.reserveUpload
    .mockResolvedValueOnce({ media_id: 'm-failed', upload_url: 'https://s/1', expires_at: 'x' })
    .mockResolvedValueOnce({ media_id: 'm-retry', upload_url: 'https://s/2', expires_at: 'x' });
  mockApi.saveCard.mockResolvedValue(staffCard({ version: 3 }));
  await renderScreen(<CardEditor card={ownerCard()} mode="owner" />, memberTrainerMe);
  await typeBio('הטקסט שלי');
  await press('photo-pick');
  await waitFor(() => expect(screen.getByText(he('media.uploadFailed'))).toBeTruthy());
  expect(screen.getByTestId('bio-input').props.value).toBe('הטקסט שלי');
  await press('card-save');
  expect(mockApi.saveCard).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(mockApi.saveCard.mock.calls[0][2])).not.toContain('m-failed');
  expect(mockApi.saveCard.mock.calls[0][2]).toEqual({ bio: 'הטקסט שלי', expected_version: 2 });

  // A retry reserves a fresh upload.
  await press('photo-pick');
  await waitFor(() => expect(mockApi.reserveUpload).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(he('media.uploadFailed'))).toBeNull());
  await press('card-save');
  expect(mockApi.saveCard.mock.calls[1][2]).toMatchObject({ photo_media_id: 'm-retry' });
});

it('VERSION_CONFLICT keeps the typed bio and shows the conflict message', async () => {
  mockApi.saveCard.mockRejectedValue(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }));
  mockApi.card.mockResolvedValue(staffCard({ version: 5 }));
  await renderScreen(<CardEditor card={ownerCard()} mode="owner" />, memberTrainerMe);
  await typeBio('הטקסט שלי');
  await press('card-save');
  const text = errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' });
  await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
  expect(screen.getByTestId('bio-input').props.value).toBe('הטקסט שלי');
  await waitFor(() => expect(mockApi.card).toHaveBeenCalled());
});

it('media_complete false disables photo controls but bio stays editable', async () => {
  await renderScreen(<CardEditor card={ownerCard({ media_complete: false })} mode="owner" />, memberTrainerMe);
  expect(screen.getByTestId('photo-pick')).toBeDisabled();
  expect(screen.getByTestId('background-pick')).toBeDisabled();
  expect(screen.getAllByText(he('branch.mediaUnavailable')).length).toBeGreaterThan(0);
  await typeBio('עדיין אפשר');
  expect(screen.getByTestId('bio-input').props.value).toBe('עדיין אפשר');
  expect(screen.getByTestId('card-save')).toBeEnabled();
});

it('card-edit route: own-card check failing shows retry, not manager mode', async () => {
  await AsyncStorage.setItem('acting-role', 'manager');
  mockApi.card.mockResolvedValue(ownerCard());
  mockApi.myCard.mockRejectedValue(new ApiProblem({ status: 503, code: 'INTERNAL', message: 'x' }));
  const managerTrainerMe = {
    ...memberMe,
    branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager', 'trainer'] }],
  };
  await renderScreen(<CardEditRoute />, managerTrainerMe);
  expect(await screen.findByTestId('card-edit-retry')).toBeTruthy();
  expect(screen.queryByTestId('reason-input')).toBeNull();
  mockApi.myCard.mockResolvedValue(ownerCard());
  await press('card-edit-retry');
  expect(await screen.findByTestId('bio-input')).toBeTruthy();
  // Owner mode: no reason field even though acting as manager.
  expect(screen.queryByTestId('reason-input')).toBeNull();
});

it('a saved card opens the saved window', async () => {
  mockApi.saveCard.mockResolvedValue(staffCard({ bio: 'חדש', version: 3 }));
  await renderScreen(<CardEditor card={ownerCard()} mode="owner" />, memberTrainerMe);
  await typeBio('חדש');
  await press('card-save');
  await expectSuccess(he('feedback.saved'));
  expect(screen.queryByTestId('card-saved')).toBeNull();
});
