import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { ApiProblem } from '@omni/api-client';
import CardRoute from '../../src/app/(tabs)/branch/team/[staffId]';
import { CardView } from '../../src/cards/CardView';
import { he, isolated, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { certificate, staffCard } from './fixtures';
import { inheritedColor } from '../inheritedColor';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable } from 'react-native';
import type { ActingRole } from '@omni/api-client';
import { useActingRole } from '../../src/session/SessionProvider';

function RoleSwitch({ to }: { to: ActingRole }) {
  const { setRole } = useActingRole();
  return <Pressable testID="role-switch" onPress={() => void setRole(to)} />;
}

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useLocalSearchParams: () => ({ staffId: 's1' }),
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

const managerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager'] }],
};
const managerTrainerMe = {
  ...memberMe,
  branches: [{ branch_id: PILOT_BRANCH, admission: 'admitted', staff_roles: ['manager', 'trainer'] }],
};
const notFound = () => new ApiProblem({ status: 404, code: 'NOT_FOUND', message: 'x' });

let openURL: jest.SpyInstance;
beforeEach(() => {
  resetMocks();
  mockPush.mockReset();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => {
  openURL.mockRestore();
});

const view = (card = staffCard(), viewer: 'other' | 'owner' | 'manager' = 'other', extra = {}) =>
  renderScreen(<CardView card={card} viewer={viewer} onImageExpired={jest.fn()} {...extra} />, memberMe);

it('member sees no phone actions when phone is null', async () => {
  await view();
  expect(screen.getByText('אבי כהן')).toBeTruthy();
  expect(screen.queryByText(he('card.call'))).toBeNull();
  expect(screen.queryByText(he('card.whatsapp'))).toBeNull();
});

it('phone shown in Ltr with call and WhatsApp', async () => {
  await view(staffCard({ phone: { e164: '+972500000009', whatsapp_url: 'https://wa.me/972500000009' } }));
  expect(inheritedColor(screen.getByText(isolated('+972500000009')))).toBeDefined();
  await fireEvent.press(screen.getByText(he('card.call')));
  expect(openURL).toHaveBeenCalledWith('tel:+972500000009');
  await fireEvent.press(screen.getByText(he('card.whatsapp')));
  expect(openURL).toHaveBeenCalledWith('https://wa.me/972500000009');
});

it('social link opens its url', async () => {
  await view(staffCard({ social_links: [{ platform: 'instagram', url: 'https://instagram.com/avi' }] }));
  await fireEvent.press(screen.getByText('Instagram'));
  expect(openURL).toHaveBeenCalledWith('https://instagram.com/avi');
});

it('certificate tile opens viewer route', async () => {
  await view(staffCard({ certificates: [certificate('c1')] }));
  expect(screen.getByText(he('card.certificates'))).toBeTruthy();
  await fireEvent.press(screen.getByText('תעודה c1'));
  expect(mockPush).toHaveBeenCalledWith('/certificate/s1/c1');
});

it('owner sees hidden photo marked מוסתר', async () => {
  await view(staffCard({ photo_hidden: true }), 'owner');
  expect(screen.getByText('מוסתר')).toBeTruthy();
});

it('other viewers never see the hidden mark', async () => {
  await view(staffCard({ photo_hidden: true }), 'other');
  expect(screen.queryByText('מוסתר')).toBeNull();
});

it('manager sees Manage visibility; owner does not', async () => {
  const onManage = jest.fn();
  const onEdit = jest.fn();
  const first = await view(staffCard(), 'manager', { onManage, onEdit });
  await fireEvent.press(screen.getByText(he('card.manage')));
  expect(onManage).toHaveBeenCalled();
  await fireEvent.press(screen.getByText(he('card.edit')));
  expect(onEdit).toHaveBeenCalled();
  await first.unmount();
  await view(staffCard(), 'owner', { onManage, onEdit });
  expect(screen.queryByText(he('card.manage'))).toBeNull();
  expect(screen.getByText(he('card.edit'))).toBeTruthy();
});

it('other viewer has neither edit nor manage', async () => {
  await view(staffCard(), 'other', { onManage: jest.fn(), onEdit: jest.fn() });
  expect(screen.queryByText(he('card.edit'))).toBeNull();
  expect(screen.queryByText(he('card.manage'))).toBeNull();
});

describe('card route', () => {
  beforeEach(() => mockApi.myCard.mockResolvedValue(null));

  it('manager viewing another card gets manage', async () => {
    mockApi.card.mockResolvedValue(staffCard());
    mockApi.myCard.mockRejectedValue(notFound());
    await renderScreen(<CardRoute />, managerMe);
    expect(await screen.findByText(he('card.manage'))).toBeTruthy();
    expect(mockApi.card).toHaveBeenCalledWith(PILOT_BRANCH, 's1', 'manager');
  });

  it('Manage visibility opens the centred window on the page, with no route push', async () => {
    mockApi.card.mockResolvedValue(staffCard({ hidden: false, photo_hidden: false, background_hidden: false }));
    mockApi.myCard.mockRejectedValue(notFound());
    await renderScreen(<CardRoute />, managerMe);
    expect(screen.queryByTestId('visibility-modal')).toBeNull();
    await fireEvent.press(await screen.findByText(he('card.manage')));
    expect(await screen.findByTestId('visibility-modal')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('vis-card')).toBeTruthy();
  });

  it('closing the visibility window comes before the saved window', async () => {
    mockApi.card.mockResolvedValue(staffCard({ hidden: false, photo_hidden: false, background_hidden: false }));
    mockApi.myCard.mockRejectedValue(notFound());
    mockApi.setVisibility.mockResolvedValue(staffCard({ hidden: true, version: 3 }));
    await renderScreen(<CardRoute />, managerMe);
    await fireEvent.press(await screen.findByText(he('card.manage')));
    await fireEvent.changeText(await screen.findByTestId('reason-input'), 'בקשה');
    await fireEvent(screen.getByTestId('vis-card'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('visibility-apply'));
    await screen.findByTestId('success-modal');
    expect(screen.queryByTestId('visibility-modal')).toBeNull();
  });

  it('owner acting as manager is treated as owner', async () => {
    mockApi.card.mockResolvedValue(staffCard());
    mockApi.myCard.mockResolvedValue(staffCard());
    await renderScreen(<CardRoute />, managerTrainerMe);
    expect(await screen.findByText(he('card.edit'))).toBeTruthy();
    await waitFor(() => expect(mockApi.myCard).toHaveBeenCalled());
    expect(screen.queryByText(he('card.manage'))).toBeNull();
  });

  it('member sees a plain card', async () => {
    mockApi.card.mockResolvedValue(staffCard());
    await renderScreen(<CardRoute />, memberMe);
    expect(await screen.findByText('אבי כהן')).toBeTruthy();
    expect(screen.queryByText(he('card.edit'))).toBeNull();
    expect(screen.queryByText(he('card.manage'))).toBeNull();
  });

  it('switching the acting role refetches the card for that role', async () => {
    await AsyncStorage.setItem('acting-role', 'manager');
    mockApi.card.mockResolvedValue(staffCard());
    await renderScreen(
      <>
        <RoleSwitch to="trainer" />
        <CardRoute />
      </>,
      managerTrainerMe,
    );
    expect(await screen.findByText(he('card.manage'))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('role-switch'));
    await waitFor(() => expect(mockApi.card).toHaveBeenCalledWith(PILOT_BRANCH, 's1', 'trainer'));
    await waitFor(() => expect(screen.queryByText(he('card.manage'))).toBeNull());
  });

  it('own-card check failing shows retry, not the manager view', async () => {
    await AsyncStorage.setItem('acting-role', 'manager');
    mockApi.card.mockResolvedValue(staffCard());
    mockApi.myCard.mockRejectedValue(new ApiProblem({ status: 503, code: 'INTERNAL', message: 'x' }));
    await renderScreen(<CardRoute />, managerTrainerMe);
    expect(await screen.findByTestId('card-retry')).toBeTruthy();
    expect(screen.queryByText(he('card.manage'))).toBeNull();
    mockApi.myCard.mockResolvedValue(staffCard());
    await fireEvent.press(screen.getByTestId('card-retry'));
    expect(await screen.findByText(he('card.edit'))).toBeTruthy();
    expect(screen.queryByText(he('card.manage'))).toBeNull();
  });

  it('NOT_FOUND shows card.notFound', async () => {
    mockApi.card.mockRejectedValue(notFound());
    await renderScreen(<CardRoute />, memberMe);
    expect(await screen.findByText(he('card.notFound'))).toBeTruthy();
  });
});
