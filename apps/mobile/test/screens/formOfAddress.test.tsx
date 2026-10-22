import { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import FormOfAddress from '../../src/app/(onboarding)/form-of-address';
import { baseMe, he, queryClient, renderScreen } from './helpers';
import { mockApi, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

beforeEach(resetMocks);

const me = (version: number) => ({ ...baseMe, account_version: version, profile_completion_required: true });

it('tapping the feminine choice saves it against the current account version', async () => {
  mockApi.putSignupProfile.mockResolvedValue({ language: 'he', form_of_address: 'feminine', account_version: 4 });
  await renderScreen(<FormOfAddress />, me(3));
  await fireEvent.press(await screen.findByText(he('formOfAddress.feminine')));
  await waitFor(() => expect(mockApi.putSignupProfile).toHaveBeenCalledTimes(1));
  expect(mockApi.putSignupProfile).toHaveBeenCalledWith(
    { form_of_address: 'feminine', expected_version: 3 },
    { idempotencyKey: expect.any(String) },
  );
});

it('a VERSION_CONFLICT refetches me and retries once with the new version', async () => {
  mockApi.putSignupProfile
    .mockRejectedValueOnce(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }))
    .mockResolvedValueOnce({ language: 'he', form_of_address: 'masculine', account_version: 8 });
  await renderScreen(<FormOfAddress />, me(3));
  mockApi.me.mockResolvedValue(me(7));
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(await screen.findByText(he('formOfAddress.masculine')));
  await waitFor(() => expect(mockApi.putSignupProfile).toHaveBeenCalledTimes(2));
  expect(mockApi.putSignupProfile.mock.calls[1][0]).toEqual({ form_of_address: 'masculine', expected_version: 7 });
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
});

it('a second conflict is shown, not retried again', async () => {
  mockApi.putSignupProfile.mockRejectedValue(new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' }));
  await renderScreen(<FormOfAddress />, me(3));
  mockApi.me.mockResolvedValue(me(7));
  await fireEvent.press(await screen.findByText(he('formOfAddress.preferNotToSay')));
  await waitFor(() => expect(mockApi.putSignupProfile).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' }))).toBeTruthy();
});
