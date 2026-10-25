import { ApiProblem } from '@omni/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import BranchPublic from '../../src/app/branch-public';
import { BranchPage } from '../../src/branch/BranchPage';
import { ContactActions } from '../../src/branch/ContactActions';
import { he, isolated, renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { branchInfo } from './fixtures';
import { inheritedColor } from '../inheritedColor';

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

let open: jest.SpyInstance;
beforeEach(() => {
  resetMocks();
  open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
});
afterEach(() => jest.restoreAllMocks());

it('no map buttons when map_links is null', async () => {
  await renderScreen(<ContactActions info={branchInfo({ map_links: null })} os="ios" />, null);
  expect(screen.queryByText('Google Maps')).toBeNull();
  expect(screen.queryByText('Waze')).toBeNull();
  expect(screen.queryByText('Apple Maps')).toBeNull();
});

it('Apple Maps only on iOS', async () => {
  const info = branchInfo();
  const { unmount } = await renderScreen(<ContactActions info={info} os="android" />, null);
  expect(screen.getByText('Google Maps')).toBeTruthy();
  expect(screen.getByText('Waze')).toBeTruthy();
  expect(screen.queryByText('Apple Maps')).toBeNull();
  await unmount();
  await renderScreen(<ContactActions info={info} os="ios" />, null);
  expect(screen.getByText('Apple Maps')).toBeTruthy();
  await fireEvent.press(screen.getByText('Apple Maps'));
  expect(open).toHaveBeenCalledWith('https://maps.apple.example.test/a');
});

it('omits a null customer service phone', async () => {
  const base = branchInfo();
  await renderScreen(
    <ContactActions info={branchInfo({ phones: { ...base.phones, customer_service: null } })} os="android" />,
    null,
  );
  expect(screen.getByText(he('branch.reception'))).toBeTruthy();
  expect(screen.queryByText(he('branch.customerService'))).toBeNull();
});

it('pressing reception opens tel_url', async () => {
  await renderScreen(<ContactActions info={branchInfo()} os="android" />, null);
  const number = screen.getByText(isolated('+972500000001'));
  expect(number.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr' }));
  expect(inheritedColor(number)).toBeDefined();
  await fireEvent.press(screen.getByText(he('branch.reception')));
  expect(open).toHaveBeenCalledWith('tel:+972500000001');
});

it('WhatsApp button opens whatsapp_url', async () => {
  await renderScreen(<ContactActions info={branchInfo()} os="android" />, null);
  await fireEvent.press(screen.getByText(he('branch.contactWhatsApp')));
  expect(open).toHaveBeenCalledWith('https://wa.me/972500000003');
});

it('gallery tile opens the viewer at that index', async () => {
  await renderScreen(<BranchPage info={branchInfo()} onImageExpired={() => {}} />, null);
  expect(screen.queryByTestId('viewer-counter')).toBeNull();
  await fireEvent.press(screen.getByTestId('gallery-tile-1'));
  const counter = await screen.findByTestId('viewer-counter');
  expect(counter).toHaveTextContent(isolated('2 / 3'));
  await fireEvent.press(screen.getByLabelText(he('viewer.close')));
  await waitFor(() => expect(screen.queryByTestId('viewer-counter')).toBeNull());
});

it('load error shows branch.loadFailed with retry', async () => {
  mockApi.publicBranch.mockRejectedValueOnce(new ApiProblem({ status: 404, code: 'NOT_FOUND', message: 'x' }));
  mockApi.publicBranch.mockResolvedValueOnce(branchInfo());
  await renderScreen(<BranchPublic />, null);
  expect(await screen.findByText(he('branch.loadFailed'))).toBeTruthy();
  await fireEvent.press(screen.getByText(he('common.retry')));
  expect(await screen.findByText(he('hours.title'))).toBeTruthy();
  expect(mockApi.publicBranch).toHaveBeenCalledTimes(2);
  expect(mockApi.publicBranch).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
});
