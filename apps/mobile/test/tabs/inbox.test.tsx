import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import Inbox from '../../src/app/(tabs)/inbox/index';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe, note, page } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
});

it('tabs: lists the newest item first and marks only the unread one', async () => {
  mockApi.notifications.mockResolvedValue(
    page([note('old', '2026-10-20T08:00:00Z', '2026-10-20T09:00:00Z'), note('new', '2026-10-21T08:00:00Z')]),
  );
  await renderScreen(<Inbox />, memberMe);
  const newest = await screen.findByTestId('inbox-item-new');
  const order = screen.getAllByTestId(/^inbox-item-/).map((n) => n.props.testID);
  expect(order).toEqual(['inbox-item-new', 'inbox-item-old']);
  expect(mockApi.notifications).toHaveBeenCalledWith(PILOT_BRANCH, 'member', { limit: '30' });
  // The marker is text, and the row is announced as unread.
  expect(screen.getAllByText(he('inbox.unread'))).toHaveLength(1);
  expect(newest.props.accessibilityLabel).toContain(he('inbox.unread'));
  expect(screen.getByTestId('inbox-item-old').props.accessibilityLabel).not.toContain(he('inbox.unread'));
  await fireEvent.press(newest);
  expect(mockPush).toHaveBeenCalledWith('/inbox/new');
});

it('tabs: an empty inbox shows the empty text', async () => {
  mockApi.notifications.mockResolvedValue(page([]));
  await renderScreen(<Inbox />, memberMe);
  expect(await screen.findByText('אין התראות חדשות')).toBeTruthy();
});

it('tabs: load more follows the cursor', async () => {
  mockApi.notifications
    .mockResolvedValueOnce(page([note('b', '2026-10-21T08:00:00Z')], 'cur-1'))
    .mockResolvedValueOnce(page([note('a', '2026-10-20T08:00:00Z')]));
  await renderScreen(<Inbox />, memberMe);
  await fireEvent.press(await screen.findByTestId('inbox-load-more'));
  await waitFor(() => expect(screen.getByTestId('inbox-item-a')).toBeTruthy());
  expect(mockApi.notifications).toHaveBeenLastCalledWith(PILOT_BRANCH, 'member', { limit: '30', cursor: 'cur-1' });
  expect(screen.queryByTestId('inbox-load-more')).toBeNull();
});
