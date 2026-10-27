import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { defaultPackageExpiry } from '@omni/booking-domain';
import { todayLocal } from '../../src/appointments/time';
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
const pkg = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  member_id: MEMBER_ID,
  count: 10,
  used: 2,
  remaining: 8,
  expires_on: '2027-03-01',
  expired_now: false,
  price_per_workout_minor: null,
  kind: 'personal',
  couple_purchase_id: null,
  purchased_at: '2026-10-01T08:00:00Z',
  version: 1,
  ...over,
});
const credit = (available: number, expiredUnused = 0) => ({
  available,
  expired_unused: expiredUnused,
  override_consumptions: 0,
});

const open = async (role: string, over: Record<string, unknown> = {}, packages: unknown[] = []) => {
  await asRole(role);
  mockApi.member.mockResolvedValue(memberRecord(over));
  mockApi.listPackages.mockResolvedValue(packages);
  await renderScreen(<MemberPage id={MEMBER_ID} />, asStaff(role));
  await screen.findByTestId('section-trainer');
};

beforeEach(() => {
  resetMocks();
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.providers.mockResolvedValue([]);
  mockApi.standingSeries.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue({ staff_id: 's9' });
});

it('receptionist sees counselling block only, with add button', async () => {
  await open('receptionist', { credit: null, counselling_credit: credit(4) }, [pkg({ kind: 'counselling' })]);
  expect(await screen.findByTestId('package-block-counselling')).toBeTruthy();
  expect(screen.queryByTestId('package-block-personal')).toBeNull();
  expect(screen.queryByTestId('package-block-couples')).toBeNull();
  expect(screen.getByTestId('package-add-counselling')).toBeTruthy();
  expect(screen.getByText(he('packages.left', { n: 4 }))).toBeTruthy();
});

it('trainer sees no counselling block', async () => {
  await open('trainer', { credit: credit(3), counselling_credit: null });
  expect(await screen.findByTestId('package-block-personal')).toBeTruthy();
  expect(screen.queryByTestId('package-block-counselling')).toBeNull();
  expect(screen.queryByTestId('package-add-personal')).toBeNull();
});

it('add package sends agorot and default expiry', async () => {
  mockApi.createPackage.mockResolvedValue({ package: pkg({ count: 10 }), member: memberRecord({ version: 2 }) });
  await open('manager');
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  await fireEvent.changeText(screen.getByTestId('package-count'), '10');
  await fireEvent.changeText(screen.getByTestId('package-price'), '45.5');
  await fireEvent.press(screen.getByTestId('package-confirm'));
  await waitFor(() =>
    expect(mockApi.createPackage).toHaveBeenCalledWith(
      PILOT_BRANCH,
      MEMBER_ID,
      {
        kind: 'personal',
        count: 10,
        expires_on: defaultPackageExpiry(todayLocal()).toString(),
        price_per_workout_minor: 4550,
        expected_member_version: 1,
      },
      'manager',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await expectSuccess(he('feedback.packageAdded'));
});

it('no expiry switch leaves the expiry out', async () => {
  mockApi.createPackage.mockResolvedValue({ package: pkg(), member: memberRecord({ version: 2 }) });
  await open('manager');
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  await fireEvent.changeText(screen.getByTestId('package-count'), '5');
  await fireEvent.press(screen.getByText(he('packages.noExpiry')));
  await fireEvent.press(screen.getByTestId('package-confirm'));
  await waitFor(() => expect(mockApi.createPackage).toHaveBeenCalled());
  expect(mockApi.createPackage.mock.calls[0]![2]).toEqual({ kind: 'personal', count: 5, expected_member_version: 1 });
});

it('the no expiry row is one switch of at least 44dp that the label toggles', async () => {
  await open('manager');
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  const row = screen.getByTestId('package-no-expiry');
  expect(row.props.accessibilityRole).toBe('switch');
  expect(row.props.accessibilityState).toMatchObject({ checked: false });
  expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(44);
  expect(screen.getByTestId('package-date')).toBeTruthy();
  await fireEvent.press(screen.getByText(he('packages.noExpiry')));
  expect(screen.getByTestId('package-no-expiry').props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.queryByTestId('package-date')).toBeNull();
  await fireEvent.press(screen.getByText(he('packages.noExpiry')));
  expect(screen.getByTestId('package-date')).toBeTruthy();
});

it('the extend sheet no expiry label toggles it too', async () => {
  await open('manager', {}, [pkg()]);
  await fireEvent.press(await screen.findByTestId('package-extend-p1'));
  expect(screen.getByTestId('extend-date')).toBeTruthy();
  await fireEvent.press(screen.getByText(he('packages.noExpiry')));
  expect(screen.getByTestId('extend-no-expiry').props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.queryByTestId('extend-date')).toBeNull();
});

it('missing count shows red line, no request', async () => {
  await open('manager');
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  await fireEvent.press(screen.getByTestId('package-confirm'));
  expect(screen.getByTestId('package-count-error')).toHaveTextContent(he('packages.countInvalid'));
  expect(mockApi.createPackage).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('package-count'), '201');
  await fireEvent.press(screen.getByTestId('package-confirm'));
  expect(screen.getByTestId('package-count-error')).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('package-count'), '5');
  await fireEvent.changeText(screen.getByTestId('package-price'), '100001');
  await fireEvent.press(screen.getByTestId('package-confirm'));
  expect(screen.getByTestId('package-price-error')).toHaveTextContent(he('packages.priceInvalid'));
  expect(mockApi.createPackage).not.toHaveBeenCalled();
});

it('couples is not offered without a live partner', async () => {
  await open('manager');
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  await screen.findByTestId('package-count');
  expect(screen.queryByTestId('package-kind-couples')).toBeNull();
});

it('couples package for a linked member sends the couples kind and says both partners get it', async () => {
  mockApi.createPackage.mockResolvedValue({ packages: [pkg(), pkg()], member: memberRecord({ version: 2 }) });
  await open('manager', { couple_id: 'c1', partner: { member_id: 'm2', display_name: 'Eli' } });
  await fireEvent.press(await screen.findByTestId('package-add-personal'));
  await fireEvent.press(screen.getByTestId('package-kind-couples'));
  expect(screen.getByText(he('packages.couplesNote', { name: 'Eli' }))).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('package-count'), '8');
  await fireEvent.press(screen.getByTestId('package-confirm'));
  await waitFor(() => expect(mockApi.createPackage).toHaveBeenCalled());
  expect(mockApi.createPackage.mock.calls[0]![2]).toMatchObject({ kind: 'couples', count: 8 });
});

it('manager sees extend expiry', async () => {
  mockApi.extendPackageExpiry.mockResolvedValue(pkg({ expires_on: '2027-04-01', version: 2 }));
  await open('manager', {}, [pkg()]);
  await fireEvent.press(await screen.findByTestId('package-extend-p1'));
  await fireEvent.press(screen.getByTestId('extend-confirm'));
  expect(screen.getByTestId('extend-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.extendPackageExpiry).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('extend-reason'), 'agreed at the desk');
  await fireEvent.press(screen.getByTestId('extend-confirm'));
  await waitFor(() =>
    expect(mockApi.extendPackageExpiry).toHaveBeenCalledWith(
      PILOT_BRANCH,
      MEMBER_ID,
      'p1',
      { expires_on: '2027-04-01', expected_version: 1, reason: 'agreed at the desk' },
      'manager',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await expectSuccess(he('feedback.expiryExtended'));
});

it('only a manager sees extend expiry', async () => {
  await open('consultant', {}, [pkg()]);
  await screen.findByTestId('package-row-p1');
  expect(screen.queryByTestId('package-extend-p1')).toBeNull();
});

it('shows the expiry date in words, and expired-but-unused', async () => {
  await open('manager', { credit: credit(1, 3) }, [pkg()]);
  await screen.findByTestId('package-row-p1');
  expect(screen.getByText(he('packages.expiredUnused', { n: 3 }))).toBeTruthy();
  expect(screen.getByText(new RegExp(he('calendar.month.3')))).toBeTruthy();
});
