import AsyncStorage from '@react-native-async-storage/async-storage';
import aesjs from 'aes-js';
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

// The LargeSecureStore pattern from the Supabase Expo guide. A session is too big for SecureStore, so it is
// AES-CTR encrypted into AsyncStorage and only the random 256-bit key sits in SecureStore. Hermes may lack
// crypto.getRandomValues, so all randomness comes from expo-crypto. Every write draws a fresh key and counter.
const toHex = (b: Uint8Array) => aesjs.utils.hex.fromBytes(b);
const fromHex = (s: string) => aesjs.utils.hex.toBytes(s);

/** The key the Supabase client keeps its session under. */
export const AUTH_STORAGE_KEY = 'omni-auth';

export const largeSecureStore = {
  async getItem(key: string): Promise<string | null> {
    const stored = await AsyncStorage.getItem(key);
    if (!stored) return null;
    const keyHex = await SecureStore.getItemAsync(key);
    if (!keyHex) return null;
    try {
      const iv = fromHex(stored.slice(0, 32));
      const cipher = new aesjs.ModeOfOperation.ctr(fromHex(keyHex), new aesjs.Counter(iv));
      return aesjs.utils.utf8.fromBytes(cipher.decrypt(fromHex(stored.slice(32))));
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    const encryptionKey = getRandomBytes(32);
    const iv = getRandomBytes(16);
    const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(iv));
    const encrypted = cipher.encrypt(aesjs.utils.utf8.toBytes(value));
    await SecureStore.setItemAsync(key, toHex(encryptionKey));
    await AsyncStorage.setItem(key, toHex(iv) + toHex(encrypted));
  },
  async removeItem(key: string): Promise<void> {
    await SecureStore.deleteItemAsync(key);
    await AsyncStorage.removeItem(key);
  },
};
