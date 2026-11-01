import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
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
const LINKED = '44444444-4444-4444-8444-444444444444';
const IDLE = '55555555-5555-4555-8555-555555555555';
const COUPLE = '77777777-7777-4777-8777-777777777777';

const asStaff = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});
const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const other = (id: string, name: string, over: Record<string, unknown> = {}) =>
  memberRecord({ id, display_name: name, phone_e164: '+972500000009', ...over });

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  mockBack.mockReset();
  await asRole('consultant');
  mockApi.member.mockImplementation(async (_b: string, id: string) =>
    id === OTHER ? other(OTHER, 'Eli', { version: 4 }) : memberRecord(),
  );
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([]);
  mockApi.members.mockResolvedValue(
    apptPage([
      memberRecord(),
      other(OTHER, 'Eli', { version: 4 }),
      other(LINKED, 'Lior', { couple_id: 'c9' }),
      other(IDLE, 'Idan', { active: false, bookable: false }),
    ]),
  );
});

describe('the partner section', () => {
  it('shows the link button to consultant and manager with a trainer', async () => {
    for (const role of ['consultant', 'manager']) {
      await asRole(role);
      const view = await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
      await fireEvent.press(await screen.findByTestId('partner-link'));
      expect(mockPush).toHaveBeenLastCalledWith(`/(tabs)/appointments/link/${MEMBER_ID}`);
      view.unmount();
    }
  });

  it('hides it for trainer and receptionist', async () => {
    for (const role of ['trainer', 'receptionist']) {
      await asRole(role);
      const view = await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
      await screen.findByTestId('section-partner');
      expect(screen.queryByTestId('partner-link')).toBeNull();
      view.unmount();
    }
  });

  it('asks for a trainer first when none is assigned', async () => {
    mockApi.member.mockResolvedValue(memberRecord({ assigned_trainer: null }));
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('consultant'));
    await screen.findByText(he('partner.needTrainer'));
    expect(screen.queryByTestId('partner-link')).toBeNull();
  });
});

describe('linking', () => {
  const open = async () => {
    await renderScreen(<LinkPartner memberId={MEMBER_ID} />, asStaff('consultant'));
    await screen.findByTestId(`member-${OTHER}`);
  };

  it('narrows the search to the member trainer and disables self, linked and inactive members with a word', async () => {
    await open();
    expect(mockApi.members).toHaveBeenCalledWith(PILOT_BRANCH, 'consultant', { assigned_trainer_id: 's1' });
    expect(screen.getByTestId(`member-${MEMBER_ID}`).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId(`member-${LINKED}`).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId(`member-${IDLE}`).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId(`member-${OTHER}`).props.accessibilityState.disabled).toBe(false);
    expect(screen.getAllByText(he('partner.self')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(he('partner.linked')).length).toBeGreaterThan(0);
  });

  it('confirm sends both ids and versions in that order', async () => {
    mockApi.linkCouple.mockResolvedValue({});
    await open();
    await fireEvent.press(screen.getByTestId(`member-${OTHER}`));
    await fireEvent.press(await screen.findByTestId('link-confirm'));
    await waitFor(() =>
      expect(mockApi.linkCouple).toHaveBeenCalledWith(
        PILOT_BRANCH,
        { member_ids: [MEMBER_ID, OTHER], expected_member_versions: [1, 4] },
        'consultant',
        { idempotencyKey: expect.any(String) },
      ),
    );
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it('VERSION_CONFLICT refetches both members and keeps the pick', async () => {
    mockApi.linkCouple.mockRejectedValueOnce(
      new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 2 }),
    );
    await open();
    await fireEvent.press(screen.getByTestId(`member-${OTHER}`));
    mockApi.member.mockImplementation(async (_b: string, id: string) =>
      id === OTHER ? other(OTHER, 'Eli', { version: 5 }) : memberRecord({ version: 2 }),
    );
    await fireEvent.press(await screen.findByTestId('link-confirm'));
    await screen.findByText(errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' }));
    expect(mockApi.member).toHaveBeenCalledWith(PILOT_BRANCH, MEMBER_ID, 'consultant');
    expect(mockApi.member).toHaveBeenCalledWith(PILOT_BRANCH, OTHER, 'consultant');
    expect(mockApi.linkCouple).toHaveBeenCalledTimes(1);
    mockApi.linkCouple.mockResolvedValue({});
    await fireEvent.press(screen.getByTestId('link-confirm'));
    await waitFor(() => expect(mockApi.linkCouple).toHaveBeenCalledTimes(2));
    expect(mockApi.linkCouple.mock.calls[1]![1]).toEqual({
      member_ids: [MEMBER_ID, OTHER],
      expected_member_versions: [2, 5],
    });
  });
});

describe('unlinking', () => {
  const linked = { couple_id: COUPLE, partner: { member_id: OTHER, display_name: 'Eli' } };
  const open = async () => {
    mockApi.member.mockResolvedValue(memberRecord(linked));
    mockApi.couple.mockResolvedValue({ id: COUPLE, version: 6 });
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('consultant'));
    await fireEvent.press(await screen.findByTestId('partner-unlink'));
  };

  it('reads the couple version, needs a reason, and sends both', async () => {
    mockApi.unlinkCouple.mockResolvedValue({});
    await open();
    await waitFor(() => expect(mockApi.couple).toHaveBeenCalledWith(PILOT_BRANCH, COUPLE, 'consultant'));
    await waitFor(() => expect(screen.getByTestId('unlink-confirm')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('unlink-confirm'));
    expect(screen.getByTestId('unlink-reason-error')).toHaveTextContent(he('common.reasonRequired'));
    expect(mockApi.unlinkCouple).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('unlink-reason'), 'ended');
    expect(screen.queryByTestId('unlink-reason-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('unlink-confirm'));
    await waitFor(() =>
      expect(mockApi.unlinkCouple).toHaveBeenCalledWith(
        PILOT_BRANCH,
        COUPLE,
        { reason: 'ended', expected_version: 6 },
        'consultant',
        { idempotencyKey: expect.any(String) },
      ),
    );
  });

  it('keeps the sheet open on COUPLE_HAS_FUTURE_SESSIONS', async () => {
    mockApi.unlinkCouple.mockRejectedValue(
      new ApiProblem({ status: 409, code: 'COUPLE_HAS_FUTURE_SESSIONS', message: 'x' }),
    );
    await open();
    await waitFor(() => expect(mockApi.couple).toHaveBeenCalled());
    await fireEvent.changeText(screen.getByTestId('unlink-reason'), 'ended');
    await waitFor(() => expect(screen.getByTestId('unlink-confirm')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('unlink-confirm'));
    await screen.findByText(errorMessage('COUPLE_HAS_FUTURE_SESSIONS', { lang: 'he', form: 'slash' }));
    expect(screen.getByTestId('unlink-reason').props.value).toBe('ended');
  });
});

describe('confirmation windows', () => {
  it('linking opens the window with both names', async () => {
    mockApi.linkCouple.mockResolvedValue({});
    await renderScreen(<LinkPartner memberId={MEMBER_ID} />, asStaff('consultant'));
    await fireEvent.press(await screen.findByTestId(`member-${OTHER}`));
    await fireEvent.press(await screen.findByTestId('link-confirm'));
    await expectSuccess(he('feedback.linked', { a: 'Dana', b: 'Eli' }));
  });

  it('unlinking closes the sheet, then opens the window', async () => {
    mockApi.unlinkCouple.mockResolvedValue({});
    mockApi.member.mockResolvedValue(memberRecord({ couple_id: COUPLE, partner: { member_id: OTHER, display_name: 'Eli' } }));
    mockApi.couple.mockResolvedValue({ id: COUPLE, version: 6 });
    await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('consultant'));
    await fireEvent.press(await screen.findByTestId('partner-unlink'));
    await waitFor(() => expect(screen.getByTestId('unlink-confirm')).toBeEnabled());
    await fireEvent.changeText(screen.getByTestId('unlink-reason'), 'ended');
    await fireEvent.press(screen.getByTestId('unlink-confirm'));
    await expectSuccess(he('feedback.unlinked'));
    expect(screen.queryByTestId('unlink-sheet')).toBeNull();
  });
});
