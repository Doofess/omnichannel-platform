import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import Home from '../../src/app/(tabs)/home';
import InboxItem from '../../src/app/(tabs)/inbox/[id]';
import { appt, apptPage, memberRecord, memberWithId, memberTrainerWithId } from '../appointments/fixtures';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { note } from '../tabs/fixtures';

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

const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const req = (id: string, partner: string) => ({ id, partner_name: partner, expires_at: '2026-11-03T10:00:00Z' });

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  await asRole('member');
  mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-12-01T07:00:00Z')]));
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.calendar.mockResolvedValue([]);
  mockApi.myCoupleRequests.mockResolvedValue([req('r1', 'Eli')]);
});

describe('the Home card', () => {
  it('shows the fixed title, body and buttons, one card per request', async () => {
    mockApi.myCoupleRequests.mockResolvedValue([req('r1', 'Eli'), req('r2', 'Noam')]);
    await renderScreen(<Home />, memberWithId);
    await screen.findByTestId('couple-request-r1');
    expect(screen.getByTestId('couple-request-r2')).toBeTruthy();
    expect(screen.getAllByText('בקשת קישור לאימוני זוגות')).toHaveLength(2);
    expect(screen.getByText('הצוות ביקש לקשר אותך עם Eli לאימוני זוגות.')).toBeTruthy();
    expect(screen.getByTestId('couple-confirm-r1')).toHaveTextContent('אישור');
    expect(screen.getByTestId('couple-decline-r1')).toHaveTextContent('דחייה');
    expect(screen.getByTestId('couple-request-r1-expires')).toHaveTextContent(/בנובמבר/);
  });

  it('is not shown to staff roles', async () => {
    await asRole('trainer');
    await renderScreen(<Home />, memberTrainerWithId);
    await screen.findByText(he('tabs.home'));
    expect(mockApi.myCoupleRequests).not.toHaveBeenCalled();
  });

  it('confirm sends the answer, opens the window and refetches', async () => {
    mockApi.confirmCoupleRequest.mockResolvedValue({ id: 'r1', state: 'open', couple_id: null });
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-confirm-r1'));
    await waitFor(() =>
      expect(mockApi.confirmCoupleRequest).toHaveBeenCalledWith(PILOT_BRANCH, 'r1', {
        idempotencyKey: expect.any(String),
      }),
    );
    await expectSuccess(he('feedback.coupleConfirmed'), [he('feedback.coupleConfirmedLine', { name: 'Eli' })]);
    await waitFor(() => expect(mockApi.myCoupleRequests).toHaveBeenCalledTimes(2));
  });

  it('the second confirmation says the couple is linked', async () => {
    mockApi.confirmCoupleRequest.mockResolvedValue({ id: 'r1', state: 'linked', couple_id: 'c1' });
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-confirm-r1'));
    await expectSuccess(he('feedback.coupleLinked', { name: 'Eli' }));
  });

  it('decline first opens a confirm window and sends nothing until it is confirmed', async () => {
    mockApi.declineCoupleRequest.mockResolvedValue({ id: 'r1', state: 'declined', couple_id: null });
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-decline-r1'));
    expect(await screen.findByTestId('couple-decline-sheet')).toBeTruthy();
    expect(screen.getByText(he('couple.decline.body', { name: 'Eli' }))).toBeTruthy();
    expect(mockApi.declineCoupleRequest).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('couple-decline-confirm'));
    await waitFor(() =>
      expect(mockApi.declineCoupleRequest).toHaveBeenCalledWith(PILOT_BRANCH, 'r1', {
        idempotencyKey: expect.any(String),
      }),
    );
    await expectSuccess(he('feedback.coupleDeclined'));
  });

  it('going back from the decline window sends nothing', async () => {
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-decline-r1'));
    await fireEvent.press(await screen.findByTestId('couple-decline-back'));
    expect(mockApi.declineCoupleRequest).not.toHaveBeenCalled();
  });

  it.each(['COUPLE_TRAINER_MISMATCH', 'MEMBER_ALREADY_LINKED', 'INVALID_REQUEST', 'MEMBER_INACTIVE'])(
    'a staff-worded %s answer shows member copy with a next step and leaves the card in place',
    async (code) => {
      mockApi.confirmCoupleRequest.mockRejectedValue(new ApiProblem({ status: 409, code, message: 'x' }));
      await renderScreen(<Home />, memberWithId);
      await fireEvent.press(await screen.findByTestId('couple-confirm-r1'));
      await screen.findByText('אי אפשר להשלים את הקישור מהאפליקציה. צריך לפנות לקבלה.');
      expect(screen.queryByText(errorMessage('COUPLE_TRAINER_MISMATCH', { lang: 'he', form: 'slash' }))).toBeNull();
      expect(screen.getByTestId('couple-request-r1')).toBeTruthy();
      expect(mockApi.myCoupleRequests).toHaveBeenCalledTimes(1);
    },
  );

  it('a decline that fails shows the same member copy', async () => {
    mockApi.declineCoupleRequest.mockRejectedValue(new ApiProblem({ status: 409, code: 'INVALID_REQUEST', message: 'x' }));
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-decline-r1'));
    await fireEvent.press(await screen.findByTestId('couple-decline-confirm'));
    await screen.findByText('אי אפשר להשלים את הקישור מהאפליקציה. צריך לפנות לקבלה.');
  });

  it('a network failure keeps the generic text, not the reception copy', async () => {
    mockApi.confirmCoupleRequest.mockRejectedValue(new TypeError('Network request failed'));
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-confirm-r1'));
    await screen.findByTestId('couple-request-r1-error');
    expect(screen.queryByText('אי אפשר להשלים את הקישור מהאפליקציה. צריך לפנות לקבלה.')).toBeNull();
  });

  it('closed request error leaves card with text', async () => {
    mockApi.confirmCoupleRequest.mockRejectedValue(
      new ApiProblem({ status: 409, code: 'COUPLE_REQUEST_CLOSED', message: 'x' }),
    );
    await renderScreen(<Home />, memberWithId);
    await fireEvent.press(await screen.findByTestId('couple-confirm-r1'));
    await screen.findByText(errorMessage('COUPLE_REQUEST_CLOSED', { lang: 'he', form: 'slash' }));
    expect(screen.getByTestId('couple-request-r1')).toBeTruthy();
    expect(mockApi.myCoupleRequests).toHaveBeenCalledTimes(1);
  });
});

describe('inbox taps', () => {
  const target = (kind: string, id: string) => ({
    ...note('n1', '2026-10-21T08:00:00Z', '2026-10-21T09:00:00Z'),
    target: { kind, id },
  });

  it('a couple_link_request notice opens Home for a member', async () => {
    mockApi.notification.mockResolvedValue(target('couple_request', 'r1'));
    await renderScreen(<InboxItem />, memberWithId);
    await fireEvent.press(await screen.findByTestId('inbox-open-home'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('a couple_linked notice opens Home for a member', async () => {
    mockApi.notification.mockResolvedValue(target('couple', 'c1'));
    await renderScreen(<InboxItem />, memberWithId);
    await fireEvent.press(await screen.findByTestId('inbox-open-home'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('a requester notice about a member opens the member page for staff', async () => {
    await asRole('consultant');
    mockApi.notification.mockResolvedValue(target('member', 'm9'));
    await renderScreen(<InboxItem />, memberTrainerWithId);
    await fireEvent.press(await screen.findByTestId('inbox-open-member'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/member/m9');
  });

  it('a couple_link_done notice opens the first member of the couple for staff', async () => {
    await asRole('consultant');
    mockApi.notification.mockResolvedValue(target('couple', 'c1'));
    mockApi.couple.mockResolvedValue({ id: 'c1', version: 1, member_a: { member_id: "m1", display_name: "A" }, member_b: { member_id: "m2", display_name: "B" } });
    await renderScreen(<InboxItem />, memberTrainerWithId);
    await fireEvent.press(await screen.findByTestId('inbox-open-member'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/member/m1'));
  });
});
