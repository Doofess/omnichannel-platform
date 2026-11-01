import { screen, fireEvent, waitFor } from '@testing-library/react-native';
import BranchIndex from '../../src/app/(tabs)/branch/index';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { branchInfo, media } from './fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const team = [
  { staff_id: 's2', display_name: 'תמר', roles: ['consultant'], photo: null },
  { staff_id: 's1', display_name: 'אבי', roles: ['trainer', 'consultant'], photo: media('p1') },
];
const managerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager'] }],
};

beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  mockApi.publicBranch.mockResolvedValue(branchInfo());
  mockApi.team.mockResolvedValue(team);
});

it('member sees the team list without edit action', async () => {
  await renderScreen(<BranchIndex />, memberMe);
  expect(await screen.findByText('אבי')).toBeTruthy();
  expect(mockApi.team).toHaveBeenCalledWith(PILOT_BRANCH, 'member');
  expect(screen.getByText(he('team.title'))).toBeTruthy();
  expect(screen.queryByText(he('branch.edit'))).toBeNull();
});

it('inactive member still sees the team list', async () => {
  const me = {
    ...memberMe,
    branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', member_active: false, staff_roles: [] }],
  };
  await renderScreen(<BranchIndex />, me);
  expect(await screen.findByText('תמר')).toBeTruthy();
  expect(screen.queryByText(he('branch.edit'))).toBeNull();
});

it('manager sees the edit action', async () => {
  await renderScreen(<BranchIndex />, managerMe);
  await fireEvent.press(await screen.findByText(he('branch.edit')));
  expect(mockPush).toHaveBeenCalledWith('/branch/edit-info');
});

it('a team row without a photo shows the name initials', async () => {
  await renderScreen(<BranchIndex />, memberMe);
  await screen.findByTestId('team-row-s2');
  expect(screen.getByText('ת', { includeHiddenElements: true })).toBeTruthy();
});

it('row opens the card route', async () => {
  await renderScreen(<BranchIndex />, memberMe);
  await fireEvent.press(await screen.findByTestId('team-row-s1'));
  expect(mockPush).toHaveBeenCalledWith('/branch/team/s1');
  // sorted by name, roles as words
  await waitFor(() => expect(screen.getByText(`${he('team.role.trainer')} · ${he('team.role.consultant')}`)).toBeTruthy());
});
