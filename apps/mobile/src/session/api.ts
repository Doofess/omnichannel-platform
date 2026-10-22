import { createApiClient } from '@omni/api-client';
import { getRandomBytes } from 'expo-crypto';
import { useMemo } from 'react';
import { apiUrl } from '../env';
import { reportApiProblem } from './sessionEnd';
import { supabase } from './supabase';

/** 32 lowercase hex characters from 16 random bytes; expo-crypto because Hermes may lack crypto.getRandomValues. */
export function newIdempotencyKey(): string {
  return Array.from(getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function useApi(): ReturnType<typeof createApiClient> {
  return useMemo(
    () =>
      createApiClient({
        baseUrl: apiUrl(),
        getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
        newIdempotencyKey,
        // A revoked or expired session ends from any call, not only the ones that run through a query.
        onProblem: reportApiProblem,
      }),
    [],
  );
}
