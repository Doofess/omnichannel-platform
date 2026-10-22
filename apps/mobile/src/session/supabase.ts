import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { supabasePublishableKey, supabaseUrl } from '../env';
import { AUTH_STORAGE_KEY, largeSecureStore } from './secureStorage';

// Publishable key only. detectSessionInUrl is off: the native app has no browser redirect flow.
export const supabase = createClient(supabaseUrl(), supabasePublishableKey(), {
  auth: {
    storage: largeSecureStore,
    storageKey: AUTH_STORAGE_KEY,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Refresh tokens only while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') void supabase.auth.startAutoRefresh();
  else void supabase.auth.stopAutoRefresh();
});
