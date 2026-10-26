import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import { VisibilitySheet } from '../../src/cards/VisibilitySheet';
import { expectSuccess, he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberMe } from '../tabs/fixtures';
import { certificate, staffCard } from './fixtures';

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
const CERT = '11111111-1111-4111-8111-111111111111';
const card = (over = {}) =>
  staffCard({ hidden: false, photo_hidden: false, background_hidden: false, certificates: [certificate(CERT, { hidden: false })], ...over });

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'manager');
});

const toggle = async (id: string, v = true) => {
  await fireEvent(screen.getByTestId(id), 'valueChange', v);
};
const reason = (text = 'בקשת המאמן') => fireEvent.changeText(screen.getByTestId('reason-input'), text);
const apply = async () => {
  await fireEvent.press(screen.getByTestId('visibility-apply'));
};

it('hiding the photo sends target photo with reason and expected_version', async () => {
  mockApi.setVisibility.mockResolvedValue(card({ photo_hidden: true, version: 3 }));
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle('vis-photo');
  await reason();
  await apply();
  expect(mockApi.setVisibility).toHaveBeenCalledTimes(1);
  const [branch, staff, body, role] = mockApi.setVisibility.mock.calls[0];
  expect([branch, staff, role]).toEqual([PILOT_BRANCH, 's1', 'manager']);
  expect(body).toEqual({ target: 'photo', hidden: true, reason: 'בקשת המאמן', expected_version: 2 });
});

it('each row says shown or hidden, and the word follows the switch', async () => {
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  const row = (id: string) => screen.getByTestId(`vis-${id}-word`);
  expect(row('card')).toHaveTextContent(he('visibility.shown'));
  expect(row(`cert-${CERT}`)).toHaveTextContent(he('visibility.shown'));
  await toggle('vis-card');
  expect(row('card')).toHaveTextContent(he('visibility.hidden'));
  expect(row(`cert-${CERT}`)).toHaveTextContent(he('visibility.shown'));
  await toggle('vis-card', false);
  expect(row('card')).toHaveTextContent(he('visibility.shown'));
});

it('certificate row sends certificate_id', async () => {
  mockApi.setVisibility.mockResolvedValue(card({ version: 3 }));
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle(`vis-cert-${CERT}`);
  await reason();
  await apply();
  expect(mockApi.setVisibility.mock.calls[0][2]).toEqual({
    target: 'certificate',
    certificate_id: CERT,
    hidden: true,
    reason: 'בקשת המאמן',
    // A certificate is versioned on its own: the card is v2, the certificate v1.
    expected_version: 1,
  });
});

it('certificate conflict retry sends the refetched certificate version', async () => {
  mockApi.setVisibility.mockRejectedValueOnce(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }));
  // Someone renamed the certificate meanwhile: its version moved, the card's did not.
  mockApi.card.mockResolvedValue(card({ certificates: [certificate(CERT, { hidden: false, version: 4 })] }));
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle(`vis-cert-${CERT}`);
  await reason();
  await apply();
  await waitFor(() => expect(screen.getByTestId('visibility-error')).toBeTruthy());
  mockApi.setVisibility.mockResolvedValueOnce(card({ certificates: [certificate(CERT, { hidden: true, version: 5 })] }));
  await apply();
  await waitFor(() => expect(mockApi.setVisibility).toHaveBeenCalledTimes(2));
  expect(mockApi.setVisibility.mock.calls[1][2]).toMatchObject({ target: 'certificate', expected_version: 4 });
});

it('two changes chain versions', async () => {
  mockApi.setVisibility
    .mockResolvedValueOnce(card({ hidden: true, version: 3 }))
    .mockResolvedValueOnce(card({ hidden: true, photo_hidden: true, version: 4 }));
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle('vis-photo');
  await toggle('vis-card');
  await reason();
  await apply();
  await waitFor(() => expect(mockApi.setVisibility).toHaveBeenCalledTimes(2));
  // Order is card, then photo; each call carries the version the previous call returned.
  expect(mockApi.setVisibility.mock.calls.map((c) => [c[2].target, c[2].expected_version])).toEqual([
    ['card', 2],
    ['photo', 3],
  ]);
});

it('Apply without a reason explains on tap', async () => {
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle('vis-photo');
  expect(screen.getByTestId('visibility-apply')).toBeEnabled();
  await apply();
  expect(screen.getByTestId('reason-input-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.setVisibility).not.toHaveBeenCalled();
  await reason();
  expect(screen.queryByTestId('reason-input-error')).toBeNull();
});

it('second call failing leaves the first applied and shows the error', async () => {
  mockApi.setVisibility
    .mockResolvedValueOnce(card({ hidden: true, version: 3 }))
    .mockRejectedValueOnce(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }));
  mockApi.card.mockResolvedValue(card({ hidden: true, version: 5 }));
  await renderScreen(<VisibilitySheet card={card()} />, managerMe);
  await toggle('vis-card');
  await toggle('vis-photo');
  await reason();
  await apply();
  const text = errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' });
  await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
  expect(screen.getByTestId('vis-card').props.value).toBe(true);
  expect(screen.getByTestId('vis-photo').props.value).toBe(true);
  // A retry sends only the row still differing from the latest card.
  mockApi.setVisibility.mockResolvedValueOnce(card({ hidden: true, photo_hidden: true, version: 6 }));
  await apply();
  await waitFor(() => expect(mockApi.setVisibility).toHaveBeenCalledTimes(3));
  expect(mockApi.setVisibility.mock.calls[2][2]).toMatchObject({ target: 'photo', expected_version: 5 });
});

it('a successful apply calls onDone, then opens the saved window', async () => {
  mockApi.setVisibility.mockResolvedValue(card({ photo_hidden: true, version: 3 }));
  const onDone = jest.fn();
  await renderScreen(<VisibilitySheet card={card()} onDone={onDone} />, managerMe);
  await toggle('vis-photo');
  await reason();
  await apply();
  await expectSuccess(he('feedback.saved'));
  expect(onDone).toHaveBeenCalledTimes(1);
});
