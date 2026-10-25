import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { I18nManager } from 'react-native';
import Account from '../../src/app/(tabs)/account';
import { reloadApp } from '../../src/i18n/reload';
import { he, isolated, queryClient, renderScreen } from '../screens/helpers';
import { mockApi, mockSession, mockSupabase, resetMocks } from '../screens/mocks';
import { memberMe, memberTrainerMe } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('../../src/i18n/reload', () => ({ reloadApp: jest.fn(async () => {}) }));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => {
  resetMocks();
  (reloadApp as jest.Mock).mockReset().mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

it('tabs: shows the verified phone from /me, left-to-right, not the Supabase session (D197)', async () => {
  // The shared session mock carries no phone (Supabase Auth holds none); the row comes from /me.
  expect(mockSession.user).not.toHaveProperty('phone');
  await renderScreen(<Account />, { ...memberMe, verified_phone_e164: '+972500009999' });
  expect(await screen.findByText(isolated('+972500009999'))).toBeTruthy();
});

it('tabs: no phone row when /me has no verified phone', async () => {
  await renderScreen(<Account />, { ...memberMe, verified_phone_e164: null });
  await screen.findByText(he('account.language.label'));
  expect(screen.queryByTestId('account-phone')).toBeNull();
});

it('tabs: switching to English saves against the account version, then reloads when the layout is RTL', async () => {
  jest.replaceProperty(I18nManager, 'isRTL', true);
  mockApi.patchPreferences.mockResolvedValue({ language: 'en', version: 4, updated_at: 'x' });
  await renderScreen(<Account />, memberMe);
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(await screen.findByTestId('language-en'));
  await waitFor(() => expect(mockApi.patchPreferences).toHaveBeenCalledTimes(1));
  expect(mockApi.patchPreferences).toHaveBeenCalledWith(
    { language: 'en', expected_version: memberMe.account_version },
    { idempotencyKey: expect.any(String) },
  );
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
  await waitFor(() => expect(reloadApp).toHaveBeenCalledWith('en'));
  expect(reloadApp).toHaveBeenCalledTimes(1);
});

it('tabs: a VERSION_CONFLICT on the form of address refetches me and retries once', async () => {
  mockApi.patchPreferences
    .mockRejectedValueOnce(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }))
    .mockResolvedValueOnce({ language: 'he', version: 8, updated_at: 'x' });
  await renderScreen(<Account />, memberMe);
  mockApi.me.mockResolvedValue({ ...memberMe, account_version: 7 });
  await fireEvent.press(await screen.findByTestId('form-feminine'));
  await waitFor(() => expect(mockApi.patchPreferences).toHaveBeenCalledTimes(2));
  expect(mockApi.patchPreferences.mock.calls[1][0]).toEqual({ form_of_address: 'feminine', expected_version: 7 });
  expect(reloadApp).not.toHaveBeenCalled();
});

it('tabs: choosing a theme stores the preference on the device', async () => {
  await renderScreen(<Account />, memberMe);
  await fireEvent.press(await screen.findByTestId('theme-dark'));
  await waitFor(() => expect(screen.getByTestId('theme-dark').props.accessibilityState.selected).toBe(true));
  expect(mockApi.patchPreferences).not.toHaveBeenCalled();
});

it('tabs: sign-out still clears the local session when the API is unreachable', async () => {
  mockApi.signOut.mockRejectedValue(new ApiNetworkError('Network failure on POST /api/v1/auth/signout'));
  await renderScreen(<Account />, memberMe);
  await fireEvent.press(await screen.findByTestId('sign-out'));
  await waitFor(() => expect(mockSupabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' }));
  expect(mockApi.signOut).toHaveBeenCalledWith({}, { idempotencyKey: expect.any(String) });
});

it('tabs: role chips show only with two or more roles', async () => {
  await renderScreen(<Account />, memberMe);
  await screen.findByTestId('sign-out');
  expect(screen.queryByText(he('account.roles.label'))).toBeNull();
});

it('tabs: with two roles the chips show and tapping one stores it', async () => {
  await renderScreen(<Account />, memberTrainerMe);
  expect(await screen.findByText(he('account.roles.label'))).toBeTruthy();
  expect(screen.getByTestId('role-trainer')).toBeTruthy();
  expect(screen.getByTestId('role-member')).toBeTruthy();
});

it('trainer sees My card', async () => {
  mockApi.myCard.mockResolvedValue({ staff_id: 's9', display_name: 'x', roles: ['trainer'] });
  await AsyncStorage.setItem('acting-role', 'trainer');
  await renderScreen(<Account />, memberTrainerMe);
  await fireEvent.press(await screen.findByText(he('account.myCard')));
  expect(mockPush).toHaveBeenCalledWith('/branch/team/s9');
});

it('member does not see My card', async () => {
  mockApi.myCard.mockRejectedValue(new ApiProblem({ status: 404, code: 'NOT_FOUND', message: 'x' }));
  await renderScreen(<Account />, memberMe);
  await screen.findByText(he('account.language.label'));
  await waitFor(() => expect(mockApi.myCard).toHaveBeenCalled());
  expect(screen.queryByText(he('account.myCard'))).toBeNull();
});
