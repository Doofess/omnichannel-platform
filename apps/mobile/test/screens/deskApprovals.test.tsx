import { ApiProblem } from '@omni/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import DeskApprovals from '../../src/app/desk-approvals';
import Home from '../../src/app/(tabs)/home';
import { baseMe, he, isolated, renderScreen } from './helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from './mocks';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

const meAs = (role: string) => ({
  ...baseMe,
  form_of_address: 'prefer_not_to_say',
  branches: [{ branch_id: PILOT_BRANCH, staff_roles: [role] }],
});
const rows = {
  items: [
    { id: 'r1', phone_e164: '+972500000001', requested_at: '2026-10-23T08:00:00Z', reference: 'A1B2C3', member: { id: 'm1', display_name: 'Dana Levi' }, version: 1 },
    { id: 'r2', phone_e164: '+972500000002', requested_at: '2026-10-23T09:00:00Z', reference: 'D4E5F6', member: null, version: 1 },
  ],
};

// Confirms the dialog by pressing its last (confirming) button.
function autoConfirm() {
  return jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
    buttons?.[buttons.length - 1]?.onPress?.();
  });
}

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  mockApi.listDeskRequests.mockResolvedValue(rows);
});
afterEach(() => jest.restoreAllMocks());

it('lists the rows, and Approve is disabled without a member', async () => {
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  expect(await screen.findByText('Dana Levi')).toBeTruthy();
  expect(screen.getByText(he('desk.noMember'))).toBeTruthy();
  expect(screen.getByTestId('desk-approve-r1')).toBeEnabled();
  expect(screen.getByTestId('desk-approve-r2')).toBeDisabled();
  expect(mockApi.listDeskRequests).toHaveBeenCalledWith(PILOT_BRANCH, 'receptionist');
});

it('shows each row reference in an LTR isolate', async () => {
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  await screen.findByText('Dana Levi');
  expect(screen.getByText(new RegExp('⁦A1B2C3⁩'))).toBeTruthy();
  expect(screen.getByText(new RegExp('⁦D4E5F6⁩'))).toBeTruthy();
});

it('a manager acts as manager', async () => {
  await renderScreen(<DeskApprovals />, meAs('manager'));
  await screen.findByText('Dana Levi');
  expect(mockApi.listDeskRequests).toHaveBeenCalledWith(PILOT_BRANCH, 'manager');
});

it('approving confirms, then sends the member id', async () => {
  const alert = autoConfirm();
  mockApi.approveDeskRequest.mockResolvedValue({ state: 'approved', member_id: 'm1' });
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  await fireEvent.press(await screen.findByTestId('desk-approve-r1'));
  expect(alert).toHaveBeenCalledWith(
    he('desk.confirmApprove', { name: 'Dana Levi', reference: isolated('A1B2C3') }),
    undefined,
    expect.any(Array),
  );
  expect(alert.mock.calls[0]?.[0]).toContain('A1B2C3');
  await waitFor(() =>
    expect(mockApi.approveDeskRequest).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'r1',
      { member_id: 'm1' },
      { idempotencyKey: expect.any(String) },
      'receptionist',
    ),
  );
});

it('declining confirms, then declines', async () => {
  autoConfirm();
  mockApi.declineDeskRequest.mockResolvedValue({ state: 'declined' });
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  await fireEvent.press(await screen.findByTestId('desk-decline-r2'));
  await waitFor(() =>
    expect(mockApi.declineDeskRequest).toHaveBeenCalledWith(PILOT_BRANCH, 'r2', { idempotencyKey: expect.any(String) }, 'receptionist'),
  );
});

it('a cancelled confirmation sends nothing', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  await fireEvent.press(await screen.findByTestId('desk-approve-r1'));
  expect(mockApi.approveDeskRequest).not.toHaveBeenCalled();
});

it('VERSION_CONFLICT reloads the list and shows the error', async () => {
  autoConfirm();
  mockApi.approveDeskRequest.mockRejectedValue(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }));
  await renderScreen(<DeskApprovals />, meAs('receptionist'));
  await fireEvent.press(await screen.findByTestId('desk-approve-r1'));
  await waitFor(() => expect(mockApi.listDeskRequests).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('home links to the approvals for a receptionist and a manager, not for a trainer', async () => {
  const view = await renderScreen(<Home />, meAs('trainer'));
  expect(screen.queryByTestId('desk-approvals-link')).toBeNull();
  view.unmount();
  await renderScreen(<Home />, meAs('manager'));
  await fireEvent.press(screen.getByTestId('desk-approvals-link'));
  expect(mockPush).toHaveBeenCalledWith('/desk-approvals');
});
