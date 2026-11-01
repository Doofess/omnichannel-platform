import { fireEvent } from '@testing-library/react-native';
import { renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Pressable, Text } from 'react-native';
import RootLayout from '../src/app/_layout';
import { useApi } from '../src/session/api';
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
    },
  },
}));
jest.mock('../src/env', () => ({ pilotBranchId: () => 'branch-1', apiUrl: () => 'http://api.test' }));
jest.mock('../src/i18n/reload', () => ({ reloadApp: jest.fn(async () => {}) }));

const admittedMember = {
  account_id: 'a1',
  account_version: 1,
  language: 'he',
  profile_completion_required: false,
  phone_verification_required: false,
  verified_phone_e164: null,
  branches: [{ branch_id: 'branch-1', admission: 'admitted', staff_roles: [] }],
  capabilities: [],
  passkey_enrollment_available: false,
};

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, code: string) =>
  respond(status, { type: 't', title: 'T', status, code, detail: 'd', request_id: 'r1' });

/** A screen that makes a call outside any query: the path only the client's own hook can see. */
function Home() {
  const api = useApi();
  return (
    <Pressable testID="call" onPress={() => void api.markNotificationRead('branch-1', 'member', 'n1').catch(() => {})}>
      <Text>home</Text>
    </Pressable>
  );
}

const routes = {
  _layout: RootLayout,
  index: () => <Text>index</Text>,
  'sign-in': () => <Text>sign-in</Text>,
  home: Home,
};

let nextAnswer: () => Response;

beforeEach(() => {
  jest.clearAllMocks();
  mockListeners.length = 0;
  mockCurrent = mockSession;
  global.fetch = jest.fn(async (url: string) =>
    String(url).endsWith('/me') ? respond(200, { data: admittedMember, request_id: 'r' }) : nextAnswer(),
  ) as unknown as typeof fetch;
});

async function openHomeAndCall() {
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  await fireEvent.press(screen.getByTestId('call'));
}

it('a direct API call answering UNAUTHENTICATED ends the session and lands on sign-in', async () => {
  nextAnswer = () => problem(401, 'UNAUTHENTICATED');
  await openHomeAndCall();
  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

it('SESSION_REVOKED from a direct call does the same', async () => {
  nextAnswer = () => problem(401, 'SESSION_REVOKED');
  await openHomeAndCall();
  await waitFor(() => expect(screen).toHavePathname('/sign-in'));
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
});

it('other problems leave the session alone', async () => {
  nextAnswer = () => problem(403, 'FORBIDDEN');
  await openHomeAndCall();
  await waitFor(() =>
    expect((global.fetch as jest.Mock).mock.calls.some(([u]) => String(u).includes('/notifications/'))).toBe(true),
  );
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
  expect(screen).toHavePathname('/home');
});
