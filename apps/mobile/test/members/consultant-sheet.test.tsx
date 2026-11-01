import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { MemberPage } from '../../src/members/MemberPage';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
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
const asRole = async (role: string) => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', role);
};
const prov = (id: string, name: string, kind: string, enabled = true) => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind, enabled }],
});
const C1 = '77777777-7777-4777-8777-777777777777';
const C2 = '88888888-8888-4888-8888-888888888888';

const open = async (role = 'manager', over: Record<string, unknown> = {}) => {
  await asRole(role);
  mockApi.member.mockResolvedValue(memberRecord(over));
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
  await fireEvent.press(await screen.findByTestId('consultant-open'));
};

beforeEach(() => {
  resetMocks();
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.standingSeries.mockResolvedValue([]);
  mockApi.listPackages.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue({ staff_id: 's9' });
  mockApi.providers.mockResolvedValue([
    prov(C1, 'Rina', 'consultant'),
    prov(C2, 'Omer', 'consultant'),
    prov('s1', 'Noa', 'trainer'),
    prov('s8', 'Off', 'consultant', false),
  ]);
});

it('the consultant row shows the assignee, and the button only for reception, consultant and manager', async () => {
  await asRole('manager');
  mockApi.member.mockResolvedValue(memberRecord({ assigned_consultant: { staff_id: C1, display_name: 'Rina' } }));
  const view = await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('manager'));
  expect(await screen.findByText(he('member.consultant', { name: 'Rina' }))).toBeTruthy();
  view.unmount();
  await asRole('trainer');
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff('trainer'));
  await screen.findByTestId('section-trainer');
  expect(screen.queryByTestId('consultant-open')).toBeNull();
  expect(screen.queryByTestId('section-consultant')).toBeNull();
});

it('consultant sheet requires a reason and sends reassign', async () => {
  mockApi.reassignConsultant.mockResolvedValue(memberRecord({ version: 2 }));
  await open('receptionist', {
    credit: null,
    counselling_credit: { available: 1, expired_unused: 0, override_consumptions: 0 },
  });
  await screen.findByTestId(`consultant-${C2}`);
  expect(screen.queryByTestId('consultant-s1')).toBeNull();
  expect(screen.queryByTestId('consultant-s8')).toBeNull();
  await fireEvent.press(screen.getByTestId('consultant-confirm'));
  expect(screen.getByTestId('consultant-pick-error')).toHaveTextContent(he('consultant.pickRequired'));
  await fireEvent.press(screen.getByTestId(`consultant-${C2}`));
  await fireEvent.press(screen.getByTestId('consultant-confirm'));
  expect(screen.getByTestId('consultant-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.reassignConsultant).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('consultant-reason'), 'asked for Omer');
  await fireEvent.press(screen.getByTestId('consultant-confirm'));
  await waitFor(() =>
    expect(mockApi.reassignConsultant).toHaveBeenCalledWith(
      PILOT_BRANCH,
      MEMBER_ID,
      { consultant_staff_id: C2, expected_member_version: 1, reason: 'asked for Omer' },
      'receptionist',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await expectSuccess(he('feedback.consultantChanged', { name: 'Omer' }));
});
