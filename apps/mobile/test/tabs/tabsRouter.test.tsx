import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, within } from '@testing-library/react-native';
import { renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { I18nManager, Text } from 'react-native';
import RootLayout from '../../src/app/_layout';
import Account from '../../src/app/(tabs)/account';
import TabsLayout from '../../src/app/(tabs)/_layout';
import Home from '../../src/app/(tabs)/home';
import BranchLayout from '../../src/app/(tabs)/branch/_layout';
import BranchIndex from '../../src/app/(tabs)/branch/index';
import InboxLayout from '../../src/app/(tabs)/inbox/_layout';
import Inbox from '../../src/app/(tabs)/inbox/index';
import InboxItem from '../../src/app/(tabs)/inbox/[id]';
import { he } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { branchInfo } from '../branch/fixtures';
import { memberMe, memberTrainerMe, note, page } from './fixtures';

jest.mock('../../src/i18n/reload', () => ({ reloadApp: jest.fn(async () => {}) }));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const routes = {
  _layout: RootLayout,
  index: () => <Text>index</Text>,
  'sign-in': () => <Text>sign-in</Text>,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/home': Home,
  '(tabs)/account': Account,
  '(tabs)/branch/_layout': BranchLayout,
  '(tabs)/branch/index': BranchIndex,
  '(tabs)/inbox/_layout': InboxLayout,
  '(tabs)/inbox/index': Inbox,
  '(tabs)/inbox/[id]': InboxItem,
};

// renderRouter installs fake timers, which starve React's scheduler; switch back to real ones right after rendering.
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  mockApi.notifications.mockResolvedValue(page([note('n1', '2026-10-21T08:00:00Z')]));
  mockApi.notification.mockResolvedValue(note('n1', '2026-10-21T08:00:00Z'));
  mockApi.markNotificationRead.mockResolvedValue({ id: 'n1', read_at: '2026-10-22T08:00:00Z' });
  mockApi.appointments.mockResolvedValue(page([]));
});
afterEach(() => jest.restoreAllMocks());

it('tabs: the gate lands on home with no next appointment, and the active tab carries the accent bar', async () => {
  mockApi.me.mockResolvedValue(memberMe);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  expect(await screen.findByText(he('appointments.empty.upcoming'))).toBeTruthy();
  expect(screen.getByTestId('tab-active-home')).toBeTruthy();
  expect(screen.queryByTestId('tab-active-account')).toBeNull();
  expect(screen.getByText(he('tabs.inbox'))).toBeTruthy();
  // The tabs are labels only: React Navigation's missing-icon placeholder must not render (it shows as a box).
  expect(screen.queryAllByText(String.fromCodePoint(0x23f7))).toHaveLength(0);
});

it('tab bar renders a GlassSurface background', async () => {
  mockApi.me.mockResolvedValue(memberMe);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  expect(screen.getByTestId('glass-surface')).toBeTruthy();
});

it('tab labels stay on one line and shrink to fit, so English labels never break mid-word', async () => {
  mockApi.me.mockResolvedValue(memberMe);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  for (const name of ['home', 'branch', 'inbox', 'account'] as const) {
    const label = within(screen.getByTestId(`tab-${name}`)).getByText(he(`tabs.${name}`));
    expect(label.props.numberOfLines).toBe(1);
    expect(label.props.adjustsFontSizeToFit).toBe(true);
  }
});

it('tabs: an English account on a Hebrew device keeps the layout left-to-right', async () => {
  const force = jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => {});
  jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => {});
  mockApi.me.mockResolvedValue({ ...memberMe, language: 'en' });
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  await waitFor(() => expect(force).toHaveBeenCalledWith(false));
  expect(force).not.toHaveBeenCalledWith(true);
});

it('tabs: an admitted user can move to the inbox and account without the gate sending them back', async () => {
  mockApi.me.mockResolvedValue(memberMe);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  await fireEvent.press(screen.getByTestId('tab-account'));
  await waitFor(() => expect(screen).toHavePathname('/account'));
  expect(await screen.findByTestId('sign-out')).toBeTruthy();
  expect(screen.getByTestId('tab-active-account')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('tab-inbox'));
  await waitFor(() => expect(screen).toHavePathname('/inbox'));
  expect(await screen.findByTestId('inbox-item-n1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('inbox-item-n1'));
  await waitFor(() => expect(screen).toHavePathname('/inbox/n1'));
  expect(await screen.findByText('title-n1')).toBeTruthy();
});

it('tabs: choosing the trainer role keeps the user on the app (D202)', async () => {
  await AsyncStorage.setItem('acting-role', 'member');
  mockApi.me.mockResolvedValue(memberTrainerMe);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  await fireEvent.press(screen.getByTestId('tab-account'));
  await waitFor(() => expect(screen).toHavePathname('/account'));
  await fireEvent.press(await screen.findByTestId('role-trainer'));
  await waitFor(() => expect(AsyncStorage.getItem('acting-role')).resolves.toBe('trainer'));
  expect(screen).toHavePathname('/account');
  expect(await AsyncStorage.getItem('acting-role')).toBe('trainer');
});

it('four tabs in order home, branch, inbox, account', async () => {
  mockApi.me.mockResolvedValue(memberMe);
  mockApi.publicBranch.mockResolvedValue(branchInfo());
  mockApi.team.mockResolvedValue([]);
  const rendered = renderRouter(routes, { initialUrl: '/' });
  jest.useRealTimers();
  await rendered;
  await waitFor(() => expect(screen).toHavePathname('/home'));
  const labels = screen.getAllByTestId(/^tab-(home|branch|inbox|account)$/).map((n) => n.props.testID);
  expect(labels).toEqual(['tab-home', 'tab-branch', 'tab-inbox', 'tab-account']);
});
