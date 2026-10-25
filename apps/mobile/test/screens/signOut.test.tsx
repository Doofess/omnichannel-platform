import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Image } from 'expo-image';
import FormOfAddress from '../../src/app/(onboarding)/form-of-address';
import Pending from '../../src/app/(onboarding)/pending';
import Phone from '../../src/app/(onboarding)/phone';
import { baseMe, he, renderScreen } from './helpers';
import { mockApi, mockSupabase, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('expo-image', () => ({
  Image: { clearDiskCache: jest.fn(async () => true), clearMemoryCache: jest.fn(async () => true) },
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

beforeEach(resetMocks);

const withForm = { form_of_address: 'prefer_not_to_say' };
const screens: [string, () => React.ReactElement, unknown][] = [
  ['phone (S-02)', () => <Phone />, { ...baseMe, phone_verification_required: true, ...withForm }],
  ['pending (S-03)', () => <Pending />, { ...baseMe, ...withForm }],
  ['form of address (S-08)', () => <FormOfAddress />, { ...baseMe, profile_completion_required: true }],
];

describe.each(screens)('%s', (_name, ui, me) => {
  it('offers a sign-out that tells the server and ends the local session', async () => {
    mockApi.signOut.mockResolvedValue(undefined);
    await renderScreen(ui(), me);
    expect(screen.getByText(he('account.signOut'))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sign-out'));
    await waitFor(() => expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1));
    expect(mockSupabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockApi.signOut).toHaveBeenCalledWith({}, { idempotencyKey: expect.any(String) });
  });

  it('still signs out locally when the server cannot be reached', async () => {
    mockApi.signOut.mockRejectedValue(new Error('offline'));
    await renderScreen(ui(), me);
    await fireEvent.press(screen.getByTestId('sign-out'));
    await waitFor(() => expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1));
  });
});

it('sign-out clears the image caches', async () => {
  (Image.clearDiskCache as jest.Mock).mockClear();
  (Image.clearMemoryCache as jest.Mock).mockClear();
  mockApi.signOut.mockResolvedValue(undefined);
  await renderScreen(<Pending />, { ...baseMe, ...withForm });
  await fireEvent.press(screen.getByTestId('sign-out'));
  await waitFor(() => expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1));
  expect(Image.clearDiskCache).toHaveBeenCalledTimes(1);
  expect(Image.clearMemoryCache).toHaveBeenCalledTimes(1);
});
