import { ApiProblem } from '@omni/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import InboxItem from '../../src/app/(tabs)/inbox/[id]';
import { he, queryClient, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { formatWhen } from '../../src/ui/formatWhen';
import { memberMe, note } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useLocalSearchParams: () => ({ id: 'n1' }),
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

it('tabs: opening an unread item marks it read once, even after a re-render, then refreshes the inbox', async () => {
  mockApi.notification.mockResolvedValue(note('n1', '2026-10-21T08:00:00Z'));
  // Held open until the spy is installed, so the invalidation after the call cannot slip past it.
  let finish: (v: unknown) => void = () => {};
  mockApi.markNotificationRead.mockReturnValue(new Promise((r) => (finish = r)));
  await renderScreen(<InboxItem />, memberMe);
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  finish({ id: 'n1', read_at: '2026-10-22T08:00:00Z' });
  await screen.findByText('title-n1');
  await waitFor(() => expect(mockApi.markNotificationRead).toHaveBeenCalledTimes(1));
  expect(mockApi.markNotificationRead).toHaveBeenCalledWith(PILOT_BRANCH, 'member', 'n1', {
    idempotencyKey: expect.any(String),
  });
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['inbox', PILOT_BRANCH, 'member'] }));
  // A refetch re-renders the screen with the item still unread; the guard keeps it from marking again.
  await act(async () => {
    await queryClient().invalidateQueries({ queryKey: ['inbox-item'] });
  });
  await waitFor(() => expect(mockApi.notification.mock.calls.length).toBeGreaterThan(0));
  expect(mockApi.markNotificationRead).toHaveBeenCalledTimes(1);
});

it('tabs: an already read item is not marked again', async () => {
  mockApi.notification.mockResolvedValue(note('n1', '2026-10-21T08:00:00Z', '2026-10-21T09:00:00Z'));
  await renderScreen(<InboxItem />, memberMe);
  await screen.findByText('title-n1');
  expect(mockApi.markNotificationRead).not.toHaveBeenCalled();
});

it('tabs: NOT_FOUND shows the no longer exists state', async () => {
  mockApi.notification.mockRejectedValue(new ApiProblem({ status: 404, code: 'NOT_FOUND', message: 'x' }));
  await renderScreen(<InboxItem />, memberMe);
  expect(await screen.findByText(he('inbox.gone'))).toBeTruthy();
  expect(mockApi.markNotificationRead).not.toHaveBeenCalled();
});

it('tabs: the item date is in words in branch time, with only the time in a left-to-right isolate', async () => {
  mockApi.notification.mockResolvedValue(note('n1', '2026-10-21T08:00:00Z', '2026-10-21T09:00:00Z'));
  await renderScreen(<InboxItem />, memberMe);
  await screen.findByText('title-n1');
  const shown = screen.getByText(formatWhen('2026-10-21T08:00:00Z', 'he'));
  expect(shown).toBeTruthy();
  const text = JSON.stringify(shown.props.children);
  expect(text).toMatch(/באוקטובר/);
  expect(text).toContain('\u206611:00\u2069');
});

it('inbox appointment notification opens the appointment', async () => {
  mockApi.notification.mockResolvedValue({ ...note('n1', '2026-10-21T08:00:00Z', '2026-10-21T09:00:00Z'), target: { kind: 'appointment', id: 'a1' } });
  await renderScreen(<InboxItem />, memberMe);
  await fireEvent.press(await screen.findByTestId('inbox-open-appointment'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/a1', { withAnchor: true });
});
