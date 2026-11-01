import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import SignIn from '../../src/app/(auth)/sign-in';
import { he, isolated, renderScreen } from './helpers';
import { mockApi, mockSupabase, resetMocks } from './mocks';

const mockRouterPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockRouterPush, back: jest.fn() }),
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

beforeEach(resetMocks);

async function fill(email: string, password: string) {
  await fireEvent.changeText(screen.getByTestId('email'), email);
  await fireEvent.changeText(screen.getByTestId('password'), password);
}

it('branch link navigates to /branch-public', async () => {
  await renderScreen(<SignIn />, null);
  await fireEvent.press(screen.getByText(he('branch.open')));
  expect(mockRouterPush).toHaveBeenCalledWith('/branch-public');
});

it('a valid email and password call signInWithPassword once', async () => {
  mockSupabase.auth.signInWithPassword.mockResolvedValue({ data: { session: {} }, error: null });
  await renderScreen(<SignIn />, null);
  await fill('member@example.test', 'correct horse');
  await fireEvent.press(screen.getByTestId('submit'));
  await waitFor(() => expect(mockSupabase.auth.signInWithPassword).toHaveBeenCalledTimes(1));
  expect(mockSupabase.auth.signInWithPassword).toHaveBeenCalledWith({
    email: 'member@example.test',
    password: 'correct horse',
  });
});

it('wrong credentials and an unverified email show their own messages', async () => {
  mockSupabase.auth.signInWithPassword.mockResolvedValueOnce({
    data: { session: null },
    error: { name: 'AuthApiError', code: 'invalid_credentials', status: 400, message: 'x' },
  });
  await renderScreen(<SignIn />, null);
  await fill('member@example.test', 'nope');
  await fireEvent.press(screen.getByTestId('submit'));
  expect(await screen.findByText(he('signIn.wrongCredentials'))).toBeTruthy();

  mockSupabase.auth.signInWithPassword.mockResolvedValueOnce({
    data: { session: null },
    error: { name: 'AuthApiError', code: 'email_not_confirmed', status: 400, message: 'x' },
  });
  await fireEvent.press(screen.getByTestId('submit'));
  expect(await screen.findByText(he('signIn.emailNotConfirmed'))).toBeTruthy();
});

it('offers Google only when the server lists it and the app has a native client flag', async () => {
  mockApi.authConfiguration.mockResolvedValue({
    signup_methods: ['google', 'email_password'],
    passkey_supported: false,
    phone_code_digits: 6,
  });
  await renderScreen(<SignIn />, null);
  await waitFor(() => expect(mockApi.authConfiguration).toHaveBeenCalled());
  await screen.findByText(he('signIn.emailPassword'));
  expect(screen.queryByText(he('signIn.google'))).toBeNull();
  expect(screen.queryByText(he('signIn.apple'))).toBeNull();
});

it('sign-up with no session yet shows the check-your-email state, with the address in an Ltr isolate', async () => {
  mockSupabase.auth.signUp.mockResolvedValue({ data: { session: null, user: {} }, error: null });
  await renderScreen(<SignIn />, null);
  await fireEvent.press(screen.getByTestId('toggle-mode'));
  await fill('new@example.test', 'a long password');
  await fireEvent.press(screen.getByTestId('submit'));
  await waitFor(() =>
    expect(mockSupabase.auth.signUp).toHaveBeenCalledWith({
      email: 'new@example.test',
      password: 'a long password',
    }),
  );
  const address = await screen.findByText(isolated('new@example.test'));
  expect(address.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr' }));
});

it('reset password asks for an email first, then always answers neutrally', async () => {
  mockSupabase.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  await renderScreen(<SignIn />, null);
  await fireEvent.press(screen.getByText(he('signIn.forgotPassword')));
  expect(await screen.findByText(he('signIn.enterEmail'))).toBeTruthy();
  expect(mockSupabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('email'), 'member@example.test');
  await fireEvent.press(screen.getByText(he('signIn.forgotPassword')));
  expect(await screen.findByText(he('signIn.resetSent'))).toBeTruthy();
  expect(mockSupabase.auth.resetPasswordForEmail).toHaveBeenCalledWith('member@example.test');
});
