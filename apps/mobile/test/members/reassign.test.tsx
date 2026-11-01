import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { MemberPage } from '../../src/members/MemberPage';
import { expectSuccess, he, queryClient, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { apptPage, MEMBER_ID, memberRecord, memberTrainerWithId } from '../appointments/fixtures';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const asStaff = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});
const prov = (id: string, name: string, enabled = true) => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind: 'trainer', enabled }],
});
const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const NEW = '66666666-6666-4666-8666-666666666666';

beforeEach(async () => {
  resetMocks();
  await asRole('manager');
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([prov('s1', 'Noa'), prov(NEW, 'Gil'), prov('s7', 'Off', false)]);
});

const open = async (role = 'manager', over: Record<string, unknown> = {}) => {
  await asRole(role);
  mockApi.member.mockResolvedValue(memberRecord(over));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
  await fireEvent.press(await screen.findByTestId('reassign-open'));
};

it('the button is shown to consultant and manager only', async () => {
  for (const role of ['consultant', 'manager']) {
    await asRole(role);
    mockApi.member.mockResolvedValue(memberRecord());
    const view = await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
    expect(await screen.findByTestId('reassign-open')).toBeTruthy();
    view.unmount();
  }
  for (const role of ['trainer', 'receptionist']) {
    await asRole(role);
    mockApi.member.mockResolvedValue(memberRecord());
    const view = await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
    await screen.findByTestId('section-trainer');
    expect(screen.queryByTestId('reassign-open')).toBeNull();
    view.unmount();
  }
});

it('lists enabled trainers except the current one, and shows the fixed notes', async () => {
  await open();
  await screen.findByTestId(`trainer-${NEW}`);
  expect(screen.queryByTestId('trainer-s1')).toBeNull();
  expect(screen.queryByTestId('trainer-s7')).toBeNull();
  expect(screen.getByText(he('reassign.noteOld'))).toBeTruthy();
  expect(screen.getByText(he('reassign.noteStanding'))).toBeTruthy();
});

it('the partner note shows only for a linked member', async () => {
  await open('manager');
  await screen.findByTestId(`trainer-${NEW}`);
  expect(screen.queryByTestId('reassign-couple-note')).toBeNull();
});

it('the partner note shows for a linked member', async () => {
  await open('manager', { couple_id: 'c1', partner: { member_id: 'm2', display_name: 'Eli' } });
  await screen.findByTestId('reassign-couple-note');
  expect(screen.getByText(he('reassign.noteCouple'))).toBeTruthy();
});

it('needs a trainer and a reason, then sends the version and refreshes every member key', async () => {
  mockApi.reassignTrainer.mockResolvedValue({ assignment: {}, member: memberRecord({ version: 2 }) });
  await open();
  await fireEvent.press(await screen.findByTestId('reassign-confirm'));
  expect(screen.getByTestId('reassign-pick-error')).toHaveTextContent(he('reassign.pickRequired'));
  expect(mockApi.reassignTrainer).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByTestId(`trainer-${NEW}`));
  expect(screen.queryByTestId('reassign-pick-error')).toBeNull();
  expect(screen.getByTestId('reassign-confirm')).toBeEnabled();
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  expect(screen.getByTestId('reassign-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.reassignTrainer).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('reassign-reason'), 'moved shifts');
  expect(screen.queryByTestId('reassign-reason-error')).toBeNull();
  const spy = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  await waitFor(() =>
    expect(mockApi.reassignTrainer).toHaveBeenCalledWith(
      PILOT_BRANCH,
      MEMBER_ID,
      { trainer_staff_id: NEW, expected_member_version: 1, reason: 'moved shifts' },
      'manager',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await waitFor(() => {
    const keys = spy.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey[0]);
    expect(keys).toEqual(expect.arrayContaining(['member', 'members']));
  });
});

it('VERSION_CONFLICT refetches the member, keeps reason and choice, and resends only on a new press', async () => {
  mockApi.reassignTrainer.mockRejectedValueOnce(
    new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 2 }),
  );
  await open();
  await fireEvent.press(await screen.findByTestId(`trainer-${NEW}`));
  await fireEvent.changeText(screen.getByTestId('reassign-reason'), 'moved shifts');
  mockApi.member.mockResolvedValue(memberRecord({ version: 2 }));
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  await screen.findByText(errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' }));
  expect(mockApi.member).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('reassign-reason').props.value).toBe('moved shifts');
  expect(screen.getByTestId(`trainer-${NEW}`).props.accessibilityState.selected).toBe(true);
  expect(mockApi.reassignTrainer).toHaveBeenCalledTimes(1);
  mockApi.reassignTrainer.mockResolvedValue({ assignment: {}, member: memberRecord({ version: 3 }) });
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  await waitFor(() => expect(mockApi.reassignTrainer).toHaveBeenCalledTimes(2));
  expect(mockApi.reassignTrainer.mock.calls[1]![2]).toEqual({
    trainer_staff_id: NEW,
    expected_member_version: 2,
    reason: 'moved shifts',
  });
});

it('a reassigned trainer closes the sheet, then opens the confirmation window naming the new trainer', async () => {
  mockApi.reassignTrainer.mockResolvedValue({ assignment: {}, member: memberRecord({ version: 2 }) });
  await open();
  await fireEvent.press(await screen.findByTestId(`trainer-${NEW}`));
  await fireEvent.changeText(screen.getByTestId('reassign-reason'), 'moved shifts');
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  await expectSuccess(he('feedback.reassigned', { name: 'Gil' }));
  expect(screen.queryByTestId('reassign-sheet')).toBeNull();
});

it('a refused reassign shows the error banner and no confirmation window', async () => {
  mockApi.reassignTrainer.mockRejectedValue(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x', currentVersion: 2 }));
  await open();
  await fireEvent.press(await screen.findByTestId(`trainer-${NEW}`));
  await fireEvent.changeText(screen.getByTestId('reassign-reason'), 'moved shifts');
  await fireEvent.press(screen.getByTestId('reassign-confirm'));
  await screen.findByTestId('reassign-error');
  expect(screen.queryByTestId('success-modal')).toBeNull();
});
