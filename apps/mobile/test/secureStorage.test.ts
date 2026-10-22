import AsyncStorage from '@react-native-async-storage/async-storage';
import { largeSecureStore } from '../src/session/secureStorage';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-crypto', () => {
  const { randomBytes } = jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) };
});

beforeEach(() => mockStore.clear());

it('round-trips a large value, keeping plaintext out of AsyncStorage and the key in SecureStore', async () => {
  const value = JSON.stringify({ access_token: 'x'.repeat(5000), user: { id: 'u1' } });
  await largeSecureStore.setItem('sess', value);
  expect(await largeSecureStore.getItem('sess')).toBe(value);
  expect(await AsyncStorage.getItem('sess')).not.toContain('access_token');
  expect(mockStore.get('sess')).toMatch(/^[0-9a-f]{64}$/);
});

it('returns null when missing, never the plaintext with the wrong key, and removes both halves', async () => {
  expect(await largeSecureStore.getItem('nope')).toBeNull();
  await largeSecureStore.setItem('s2', 'hello');
  mockStore.set('s2', '00'.repeat(32));
  expect(await largeSecureStore.getItem('s2')).not.toBe('hello');
  await largeSecureStore.removeItem('s2');
  expect(mockStore.has('s2')).toBe(false);
  expect(await AsyncStorage.getItem('s2')).toBeNull();
});
