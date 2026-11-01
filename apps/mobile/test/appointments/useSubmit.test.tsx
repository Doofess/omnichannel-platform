import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { act, renderHook } from '@testing-library/react-native';
import { useSubmit } from '../../src/appointments/useSubmit';

let mockN = 0;
jest.mock('../../src/session/api', () => ({
  newIdempotencyKey: () => `k${++mockN}`,
}));

beforeEach(() => {
  mockN = 0;
});

it('useSubmit reuses the key after a network error and not after a problem', async () => {
  const keys: (string | undefined)[] = [];
  const send = jest
    .fn()
    .mockImplementationOnce(async (_b: unknown, m: { idempotencyKey?: string }) => {
      keys.push(m.idempotencyKey);
      throw new ApiNetworkError('offline');
    })
    .mockImplementationOnce(async (_b: unknown, m: { idempotencyKey?: string }) => {
      keys.push(m.idempotencyKey);
      throw new ApiProblem({ status: 409, code: 'VERSION_CONFLICT', message: 'x' });
    })
    .mockImplementationOnce(async (_b: unknown, m: { idempotencyKey?: string }) => {
      keys.push(m.idempotencyKey);
      return 'ok';
    });
  const { result } = await renderHook(() => useSubmit<{ a: number }, string>(send));
  await act(async () => {
    await result.current.submit({ a: 1 });
  });
  await act(async () => {
    await result.current.submit({ a: 1 });
  });
  await act(async () => {
    await result.current.submit({ a: 1 });
  });
  expect(keys).toEqual(['k1', 'k1', 'k2']);
});

it('useSubmit ignores a second press while pending', async () => {
  let finish: (v: string) => void = () => {};
  const send = jest.fn().mockReturnValue(new Promise<string>((r) => (finish = r)));
  const { result } = await renderHook(() => useSubmit<{ a: number }, string>(send));
  let first: Promise<string | undefined> = Promise.resolve(undefined);
  await act(async () => {
    first = result.current.submit({ a: 1 });
  });
  expect(result.current.pending).toBe(true);
  await act(async () => {
    expect(await result.current.submit({ a: 1 })).toBeUndefined();
  });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish('done');
    expect(await first).toBe('done');
  });
  expect(result.current.pending).toBe(false);
});
