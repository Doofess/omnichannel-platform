import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { act, fireEvent } from '@testing-library/react-native';
import { renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';
import RootLayout from '../src/app/_layout';
import { largeSecureStore } from '../src/session/secureStorage';
import { supabase } from '../src/session/supabase';

const mockListeners: ((event: string, session: unknown) => void)[] = [];
const mockSession = { access_token: 'tok', user: { id: 'u1' } };
let mockCurrent: unknown = mockSession;

jest.mock('../src/session/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({ data: { session: mockCurrent }, error: null })),
      onAuthStateChange: jest.fn((cb: (e: string, s: unknown) => void) => {
        mockListeners.push(cb);
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }),
      signOut: jest.fn(async () => {
        mockCurrent = null;
        mockListeners.forEach((l) => l('SIGNED_OUT', null));
        return { error: null };
      }),
      stopAutoRefresh: jest.fn(async () => {}),
      startAutoRefresh: jest.fn(async () => {}),
    },
  },
}));
jest.mock('../src/session/secureStorage', () => ({
  AUTH_STORAGE_KEY: 'omni-auth',
  largeSecureStore: { removeItem: jest.fn(async () => {}) },
}));

const mockMe = jest.fn();
jest.mock('../src/session/api', () => ({ useApi: () => ({ me: mockMe }) }));
jest.mock('../src/env', () => ({ pilotBranchId: () => 'branch-1' }));
jest.mock('../src/i18n/reload', () => ({ reloadApp: jest.fn(async () => {}) }));

function Probe({ label }: { label: string }) {
  const qc = useQueryClient();
  return <Text>{`${label}:${JSON.stringify(qc.getQueryData(['me']) ?? null)}`}</Text>;
}

const routes = {
  _layout: RootLayout,
  index: () => <Text>index</Text>,
  'sign-in': () => <Probe label="sign-in" />,
  home: () => <Probe label="home" />,
  phone: () => <Text>phone</Text>,
  pending: () => <Text>pending</Text>,
  'form-of-address': () => <Text>form</Text>,
};

const admittedMember = {
  account_id: 'a1',
  account_version: 1,
  language: 'he',
  profile_completion_required: false,
  phone_verification_required: false,
  branches: [{ branch_id: 'branch-1', admission: 'admitted', staff_roles: [] }],
  capabilities: [],
  passkey_enrollment_available: false,
};

// renderRouter installs fake timers, which starve React's scheduler during async updates; each test switches back
// to real timers right after rendering.
beforeEach(() => {
  jest.clearAllMocks();
  mockListeners.length = 0;
  mockCurrent = mockSession;
});

it('a SESSION_REVOKED answer signs out once, clears the cache and lands on sign-in', async () => {
  mockMe.mockRejectedValue(
    new ApiProblem({ status: 401, code: 'SESSION_REVOKED', message: 'GET /api/v1/me failed: SESSION_REVOKED' }),
  );
  const clear = jest.spyOn(QueryClient.prototype, 'clear');
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;

  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(clear).toHaveBeenCalled();
  expect(screen.getByText('sign-in:null')).toBeTruthy();
  // Still exactly one sign-out after things settle: no retry loop.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect(mockMe).toHaveBeenCalledTimes(1);
  clear.mockRestore();
});

const revoked = () =>
  new ApiProblem({ status: 401, code: 'SESSION_REVOKED', message: 'GET /api/v1/me failed: SESSION_REVOKED' });

it('a local sign-out that comes back with an error still forgets the stored session and stops refreshing', async () => {
  mockMe.mockRejectedValue(revoked());
  (supabase.auth.signOut as jest.Mock).mockResolvedValueOnce({ error: new Error('could not read the session') });
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;

  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.stopAutoRefresh).toHaveBeenCalledTimes(1);
  expect(largeSecureStore.removeItem).toHaveBeenCalledWith('omni-auth');
});

it('a local sign-out that throws is handled the same way', async () => {
  mockMe.mockRejectedValue(revoked());
  (supabase.auth.signOut as jest.Mock).mockRejectedValueOnce(new Error('boom'));
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;

  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.stopAutoRefresh).toHaveBeenCalledTimes(1);
  expect(largeSecureStore.removeItem).toHaveBeenCalledWith('omni-auth');
});

it('a clean local sign-out leaves refreshing and storage to the library', async () => {
  mockMe.mockRejectedValue(revoked());
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;

  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.stopAutoRefresh).not.toHaveBeenCalled();
  expect(largeSecureStore.removeItem).not.toHaveBeenCalled();
});

it('an admitted member whose me() succeeds lands on home', async () => {
  mockMe.mockResolvedValue(admittedMember);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
});

it('with no stored session the app opens on sign-in without calling the API', async () => {
  mockCurrent = null;
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(mockMe).not.toHaveBeenCalled();
});

it('a me() that fails offline shows a retry instead of loading forever, and retry reaches home', async () => {
  mockMe.mockRejectedValue(new ApiNetworkError('Network failure on GET /api/v1/me'));
  // renderRouter installs fake timers, which also drive TanStack's two retries with backoff.
  const view = await renderRouter(routes, { initialUrl: '/' });
  const retry = await view.findByTestId('gate-retry', {}, { timeout: 10_000 });
  expect(supabaseSignOutCalls()).toBe(0);
  mockMe.mockResolvedValue(admittedMember);
  await fireEvent.press(retry);
  await waitFor(() => expect(screen).toHavePathname('/home'));
  expect(view.queryByTestId('gate-retry')).toBeNull();
}, 20_000);

function supabaseSignOutCalls() {
  return (supabase.auth.signOut as jest.Mock).mock.calls.length;
}
