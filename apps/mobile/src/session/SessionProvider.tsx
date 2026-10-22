import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ActingRole } from '@omni/api-client';
import type { Me } from '@omni/api-contract';
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { pilotBranchId } from '../env';
import { resolveActingRole, rolesAt } from '../gate';
import { useApi } from './api';
import './queryManagers';
import { AUTH_STORAGE_KEY, largeSecureStore } from './secureStorage';
import { endsSession, setSessionEndHandler } from './sessionEnd';
import { supabase } from './supabase';

const ACTING_ROLE_KEY = 'acting-role';
const ACTING_ROLES: readonly string[] = ['member', 'trainer', 'consultant', 'receptionist', 'manager'];

type ProblemLike = { name: string; code: string; status: number };
const isProblem = (e: unknown): e is ProblemLike =>
  e instanceof Error && e.name === 'ApiProblem' && typeof (e as { code?: unknown }).code === 'string';

type SessionValue = {
  session: Session | null;
  ready: boolean;
  signOut: () => Promise<void>;
  storedRole: ActingRole | null;
  roleLoaded: boolean;
  setStoredRole: (r: ActingRole) => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

function createQueryClient(on: { sessionEnded: () => void }): QueryClient {
  const handle = (error: unknown) => {
    if (!isProblem(error)) return;
    if (endsSession(error.code)) on.sessionEnded();
    else if (error.code === 'ADMISSION_REQUIRED' || error.code === 'STAFF_STEP_UP_REQUIRED') {
      void client.invalidateQueries({ queryKey: ['me'] });
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: handle }),
    mutationCache: new MutationCache({ onError: handle }),
    defaultOptions: {
      queries: {
        // A 4xx answer is the server's decision; asking again changes nothing.
        retry: (count, error) => !(isProblem(error) && error.status >= 400 && error.status < 500) && count < 2,
      },
    },
  });
  return client;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [storedRole, setStored] = useState<ActingRole | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const sessionRef = useRef<Session | null>(null);
  const signingOut = useRef<Promise<void> | null>(null);
  const refreshStopped = useRef(false);
  const endSession = useRef<() => void>(() => {});
  const [queryClient] = useState(() => createQueryClient({ sessionEnded: () => endSession.current() }));

  const apply = useCallback(
    (next: Session | null) => {
      const previous = sessionRef.current?.user.id;
      // A different account must never see the previous one's cached data.
      if (previous && next?.user.id !== previous) queryClient.clear();
      sessionRef.current = next;
      setSession(next);
    },
    [queryClient],
  );

  /**
   * Fallback when the library's own local sign-out failed: without this a later token refresh could sign the user
   * straight back in from the session that is still stored.
   */
  const forgetStoredSession = useCallback(async () => {
    refreshStopped.current = true;
    try {
      await supabase.auth.stopAutoRefresh();
    } catch {
      // Best effort: the stored session is removed next either way.
    }
    try {
      await largeSecureStore.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // The signed-out state still holds for this run.
    }
  }, []);

  // Concurrent failing queries share one in-flight sign-out.
  const signOut = useCallback((): Promise<void> => {
    if (signingOut.current) return signingOut.current;
    const run = (async () => {
      try {
        // Local scope: a revoked session must not need the network to be forgotten.
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        // auth-js resolves with an error, without removing the stored session, when it cannot load it.
        if (error) await forgetStoredSession();
      } catch {
        await forgetStoredSession();
      } finally {
        apply(null);
        queryClient.clear();
        setStored(null);
        void AsyncStorage.removeItem(ACTING_ROLE_KEY).catch(() => {});
      }
    })().finally(() => {
      signingOut.current = null;
    });
    signingOut.current = run;
    return run;
  }, [apply, queryClient, forgetStoredSession]);

  endSession.current = () => {
    // A late failure after the session is already gone has nothing left to end.
    if (sessionRef.current === null && !signingOut.current) return;
    void signOut();
  };

  useEffect(() => {
    let alive = true;
    supabase.auth
      .getSession()
      .then(({ data }) => alive && apply(data.session))
      .catch(() => {})
      .finally(() => alive && setReady(true));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // Refreshing was stopped by a failed sign-out; a new sign-in needs it back.
      if (event === 'SIGNED_IN' && refreshStopped.current) {
        refreshStopped.current = false;
        void supabase.auth.startAutoRefresh();
      }
      apply(next);
      setReady(true);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [apply]);

  useEffect(() => {
    setSessionEndHandler(() => endSession.current());
    return () => setSessionEndHandler(null);
  }, []);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(ACTING_ROLE_KEY)
      .then((v) => alive && v && ACTING_ROLES.includes(v) && setStored(v as ActingRole))
      .catch(() => {})
      .finally(() => alive && setRoleLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  const setStoredRole = useCallback(async (r: ActingRole) => {
    setStored(r);
    try {
      await AsyncStorage.setItem(ACTING_ROLE_KEY, r);
    } catch {
      // The choice still applies for this run.
    }
  }, []);

  const value = useMemo<SessionValue>(
    () => ({ session, ready, signOut, storedRole, roleLoaded, setStoredRole }),
    [session, ready, signOut, storedRole, roleLoaded, setStoredRole],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
    </QueryClientProvider>
  );
}

function useSessionValue(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('Session hooks must be used inside SessionProvider');
  return v;
}

export function useSession(): { session: Session | null; ready: boolean; signOut: () => Promise<void> } {
  const { session, ready, signOut } = useSessionValue();
  return { session, ready, signOut };
}

export function useMe(): UseQueryResult<Me> {
  const api = useApi();
  const { session } = useSessionValue();
  return useQuery({ queryKey: ['me'], queryFn: () => api.me(), enabled: session !== null });
}

/** The role the user is acting as at the pilot branch. `ready` is false until the stored choice has been read. */
export function useActingRole(): {
  role: ActingRole | null;
  branchId: string | null;
  ready: boolean;
  setRole: (r: ActingRole) => Promise<void>;
} {
  const { storedRole, roleLoaded, setStoredRole } = useSessionValue();
  const me = useMe().data;
  const branchId = pilotBranchId();
  const role = useMemo(() => (me ? resolveActingRole(rolesAt(me, branchId), storedRole) : null), [me, branchId, storedRole]);
  return { role, branchId, ready: roleLoaded, setRole: setStoredRole };
}
