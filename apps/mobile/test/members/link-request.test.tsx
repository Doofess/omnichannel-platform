import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t as translate } from '@omni/strings';
import { LinkPartner } from '../../src/members/LinkPartner';
import { MemberPage } from '../../src/members/MemberPage';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { apptPage, MEMBER_ID, memberRecord, memberTrainerWithId } from '../appointments/fixtures';

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const OTHER = '33333333-3333-4333-8333-333333333333';
const REQUEST = '88888888-8888-4888-8888-888888888888';

const asStaff = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});
const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const open = (over: Record<string, unknown> = {}) => ({
  id: REQUEST,
  other_member_id: OTHER,
  other_display_name: 'Eli',
  other_form_of_address: null,
  this_answer: null,
  other_answer: null,
  expires_at: '2026-11-03T10:00:00Z',
  version: 3,
  ...over,
});

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  mockBack.mockReset();
  await asRole('consultant');
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([]);
  mockApi.members.mockResolvedValue(
    apptPage([memberRecord(), memberRecord({ id: OTHER, display_name: 'Eli', phone_e164: '+972500000009', version: 4 })]),
  );
  mockApi.member.mockImplementation(async (_b: string, id: string) =>
    id === OTHER ? memberRecord({ id: OTHER, display_name: 'Eli', phone_e164: '+972500000009' }) : memberRecord(),
  );
});

describe('LinkPartner', () => {
  const pick = async () => {
    await renderScreen(<LinkPartner memberId={MEMBER_ID} />, asStaff('consultant'));
    await fireEvent.press(await screen.findByTestId(`member-${OTHER}`));
  };

  it('the confirm button reads send link request and the window says both must confirm within 7 days', async () => {
    await pick();
    expect(await screen.findByTestId('link-confirm')).toHaveTextContent(he('partner.confirm'));
    expect(he('partner.confirm')).toBe('שליחת בקשת קישור');
    expect(screen.getByText(he('partner.window'))).toBeTruthy();
    expect(he('partner.window')).toMatch(/7 ימים/);
  });

  it('after sending, the confirmation window repeats the 7-day rule', async () => {
    mockApi.createCoupleRequest.mockResolvedValue({});
    await pick();
    await fireEvent.press(await screen.findByTestId('link-confirm'));
    await expectSuccess(he('feedback.linkRequested'), [he('partner.window')]);
  });
});

describe('the partner row with an open request', () => {
  const render = async (role: string, req = open()) => {
    await asRole(role);
    mockApi.member.mockResolvedValue(memberRecord({ open_couple_request: req }));
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
    await screen.findByTestId('partner-request');
  };

  it('shows waiting for confirmation, each side state and the expiry date in words', async () => {
    await render('consultant', open({ this_answer: 'confirm' }));
    expect(screen.getByText(he('partner.pending'))).toBeTruthy();
    expect(screen.getByTestId('partner-request-this')).toHaveTextContent(
      he('partner.sideState', { name: 'Dana', state: he('partner.answered') }),
    );
    expect(screen.getByTestId('partner-request-other')).toHaveTextContent(
      he('partner.sideState', { name: 'Eli', state: he('partner.waiting') }),
    );
    expect(screen.getByTestId('partner-request-expires')).toHaveTextContent(/בנובמבר/);
    expect(screen.queryByTestId('partner-link')).toBeNull();
  });

  it('words the other side in their own form of address', async () => {
    await render('consultant', open({ other_form_of_address: 'feminine', other_answer: 'confirm' }));
    expect(screen.getByTestId('partner-request-other')).toHaveTextContent(
      he('partner.sideState', { name: 'Eli', state: translate('partner.answered', { lang: 'he', form: 'feminine' }) }),
    );
    expect(screen.getByTestId('partner-request-other')).toHaveTextContent(/אישרה/);
    expect(screen.getByTestId('partner-request-this')).toHaveTextContent(/ממתין\/ה/);
  });

  it('consultants and managers can withdraw it, receptionists cannot', async () => {
    mockApi.withdrawCoupleRequest.mockResolvedValue({});
    await render('manager');
    await fireEvent.press(screen.getByTestId('request-withdraw'));
    await waitFor(() =>
      expect(mockApi.withdrawCoupleRequest).toHaveBeenCalledWith(
        PILOT_BRANCH,
        REQUEST,
        { expected_version: 3 },
        'manager',
        { idempotencyKey: expect.any(String) },
      ),
    );
    await expectSuccess(he('feedback.linkWithdrawn'));
  });

  it('hides withdraw from a receptionist', async () => {
    await render('receptionist');
    expect(screen.queryByTestId('request-withdraw')).toBeNull();
  });

  it('receptionists and managers record the desk answer for each member who has not answered', async () => {
    mockApi.deskAnswerCoupleRequest.mockResolvedValue({});
    await render('receptionist', open({ this_answer: 'confirm' }));
    expect(screen.queryByTestId(`desk-confirm-${MEMBER_ID}`)).toBeNull();
    expect(screen.queryByTestId(`desk-decline-${MEMBER_ID}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`desk-confirm-${OTHER}`));
    await waitFor(() =>
      expect(mockApi.deskAnswerCoupleRequest).toHaveBeenCalledWith(
        PILOT_BRANCH,
        REQUEST,
        { member_id: OTHER, answer: 'confirm' },
        'receptionist',
        { idempotencyKey: expect.any(String) },
      ),
    );
    await expectSuccess(he('feedback.deskAnswered'));
  });

  it('shows both desk pairs when nobody has answered, and the decline sends decline', async () => {
    mockApi.deskAnswerCoupleRequest.mockResolvedValue({});
    await render('manager');
    expect(screen.getByTestId(`desk-confirm-${MEMBER_ID}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`desk-decline-${OTHER}`));
    await waitFor(() =>
      expect(mockApi.deskAnswerCoupleRequest).toHaveBeenCalledWith(
        PILOT_BRANCH,
        REQUEST,
        { member_id: OTHER, answer: 'decline' },
        'manager',
        { idempotencyKey: expect.any(String) },
      ),
    );
  });

  it('a consultant sees no desk buttons', async () => {
    await render('consultant');
    expect(screen.queryByTestId(`desk-confirm-${OTHER}`)).toBeNull();
  });
});
