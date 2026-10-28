import { createApiClient, type ApiClientOptions } from '@omni/api-client';
import { defaultRole, rolesAt } from '@omni/client-core/roles';
import type { BridgeResult, DesktopChallenge, RememberedUser, SessionEndReason, SignUpResult } from '../shared/bridge';
import { problemResult, toBridgeResult, type ApiClientLike, type SessionTokenPair } from './api-bridge';
import { createIdleMonitor, type IdleMonitor, type PowerLike } from './idle';
import type { RememberedStore } from './remembered';

/** Teardown requests (sign-out, revoke, photo) give up after this long, so quitting never hangs on the network. */
export const TEARDOWN_CAP_MS = 3000;
const PHOTO_CAP_MS = 5000;
const PHOTO_MAX_BYTES = 5_000_000;

// ---- the slice of the Supabase client this module uses (the real client satisfies it) -----------------------------

export interface SessionLike {
  access_token: string;
  refresh_token: string;
  user: { id: string; email?: string | undefined };
}
interface AuthErrorLike {
  name?: string;
  code?: string | undefined;
  status?: number | undefined;
}
type SessionResponse = {
  data: { user: { id: string; email?: string | undefined } | null; session: SessionLike | null };
  error: AuthErrorLike | null;
};

export interface SupabaseLike {
  auth: {
    signInWithPassword(credentials: { email: string; password: string }): Promise<SessionResponse>;
    signUp(credentials: { email: string; password: string }): Promise<SessionResponse>;
    resetPasswordForEmail(email: string): Promise<{ error: AuthErrorLike | null }>;
    setSession(tokens: { access_token: string; refresh_token: string }): Promise<SessionResponse>;
    refreshSession(): Promise<SessionResponse>;
    signOut(options?: { scope?: 'global' | 'local' | 'others' }): Promise<{ error: AuthErrorLike | null }>;
    getSession(): Promise<{ data: { session: SessionLike | null }; error: AuthErrorLike | null }>;
    onAuthStateChange(callback: (event: string, session: SessionLike | null) => void): {
      data: { subscription: { unsubscribe(): void } };
    };
    stopAutoRefresh(): Promise<void>;
  };
}

export const SUPABASE_CLIENT_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
} as const;

export interface AuthDeps {
  config: { apiUrl: string; supabaseUrl: string; supabasePublishableKey: string; pilotBranchId: string };
  remembered: RememberedStore;
  /** One client per sign-in. */
  createSupabase(url: string, key: string, options: typeof SUPABASE_CLIENT_OPTIONS): SupabaseLike;
  fetch?: typeof fetch;
  /** Turns image bytes into a small data URL, or null when they are not an image. */
  photoToDataUrl?: (bytes: Uint8Array) => string | null;
  emitSessionEnded(reason: SessionEndReason): void;
  /** The session is fully signed in (WhatsApp code verified, or a quick sign-in finished). */
  onSignedIn?(): void;
  /** Any signed-in session ended or was replaced. */
  onSignedOut?(): void;
  emitIdleWarning(secondsLeft: number): void;
  idleMinutes(): number;
  now?: () => number;
  power?: PowerLike | undefined;
}

export interface AuthService {
  signIn(email: string, password: string): Promise<BridgeResult<{ accountId: string }>>;
  signUp(email: string, password: string): Promise<BridgeResult<SignUpResult>>;
  resetPassword(email: string): Promise<BridgeResult<null>>;
  startDesktopCode(locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  verifyDesktopCode(challengeId: string, code: string): Promise<BridgeResult<{ remembered: boolean }>>;
  remembered(): Promise<BridgeResult<RememberedUser[]>>;
  quickStart(accountId: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  quickVerify(accountId: string, challengeId: string, code: string): Promise<BridgeResult<null>>;
  forget(accountId: string): Promise<BridgeResult<null>>;
  /** Ends the signed-in session (if any) and resolves when the server side is done or 3 s have passed. */
  signOut(): Promise<BridgeResult<null>>;
  /** The API client of the signed-in session, for the API bridge. Null when nobody is signed in. */
  client(): ApiClientLike | null;
  /**
   * Moves the signed-in session to the tokens a phone verification returned (or refreshes it on a replay).
   * False when nobody is signed in or Supabase refused; a session for another account ends this one.
   */
  adoptSession(tokens: SessionTokenPair | undefined): Promise<boolean>;
  touch(): void;
  stay(): void;
  setIdleMinutes(minutes: number): void;
}

type ApiClient = ReturnType<typeof createApiClient>;

interface Session {
  supabase: SupabaseLike;
  api: ApiClient;
  accountId: string;
  email: string | undefined;
  /** Latest access token, kept only so sign-out can still authenticate when the network is slow. */
  accessToken: string;
  idle: IdleMonitor;
  unsubscribe: () => void;
  ending: boolean;
}

/** Runs `fn` and resolves when it settles or when `ms` pass, whichever is first. Never rejects. */
function capped(fn: () => Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    Promise.resolve()
      .then(fn)
      .then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        () => {
          clearTimeout(timer);
          resolve();
        },
      );
  });
}

function authFailure(error: AuthErrorLike): BridgeResult<never> {
  // A failed fetch (or a 5xx gateway answer) inside Supabase: nothing was decided, the caller may retry.
  if (error.name === 'AuthRetryableFetchError') return { ok: false, network: true };
  return { ok: false, auth: error.code ?? 'unexpected_failure' };
}

/** Only the error's class name is logged: messages and causes can carry credentials. */
const logFailure = (what: string, error: unknown) =>
  console.warn(`[desktop] ${what}`, error instanceof Error ? error.name : typeof error);

export function createAuthService(deps: AuthDeps): AuthService {
  const { config, remembered } = deps;
  const doFetch: typeof fetch = deps.fetch ?? ((...a) => globalThis.fetch(...a));
  let current: Session | null = null;
  let teardowns: Promise<unknown> = Promise.resolve();

  const apiOptions = (overrides: Partial<ApiClientOptions>): ApiClientOptions => ({
    baseUrl: config.apiUrl,
    getAccessToken: async () => null,
    fetch: doFetch,
    ...overrides,
  });
  /** For the device-token routes, which send no authorization header. */
  const anonymous = createApiClient(apiOptions({}));

  const unauthenticated = (): BridgeResult<never> => problemResult(401, 'UNAUTHENTICATED');

  // ---- session lifecycle ------------------------------------------------------------------------------------

  function establish(supabase: SupabaseLike, session: SessionLike): Session {
    const previous = current;
    const s = {
      supabase,
      accountId: session.user.id,
      email: session.user.email,
      accessToken: session.access_token,
      ending: false,
    } as Session;
    s.api = createApiClient(
      apiOptions({
        getAccessToken: async () => {
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        },
        onProblem: (p) => {
          if (p.status === 401 && p.code === 'SESSION_REVOKED') void endSession(s, 'revoked');
        },
      }),
    );
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (next?.access_token) s.accessToken = next.access_token;
      // Supabase gave up on the session by itself (for example its refresh token was revoked).
      if (event === 'SIGNED_OUT' && !s.ending) void endSession(s, 'revoked');
    });
    s.unsubscribe = () => data.subscription.unsubscribe();
    s.idle = createIdleMonitor({
      minutes: deps.idleMinutes(),
      ...(deps.now && { now: deps.now }),
      power: deps.power,
      onWarn: (secondsLeft) => deps.emitIdleWarning(secondsLeft),
      onExpire: () => void endSession(s, 'idle'),
    });
    current = s;
    // A second sign-in replaces the first one: its server session is closed without telling the renderer.
    if (previous) {
      void teardown(previous, true);
      deps.onSignedOut?.();
    }
    return s;
  }

  function teardown(s: Session, remote: boolean): Promise<void> {
    if (s.ending) return Promise.resolve();
    s.ending = true;
    s.idle.stop();
    s.unsubscribe();
    if (current === s) current = null;
    void s.supabase.auth.stopAutoRefresh().catch(() => {});
    const work = (async () => {
      if (!remote) {
        // The server already ended this session: forget it here. Scope local still calls the logout endpoint, but for this one session only.
        await capped(() => s.supabase.auth.signOut({ scope: 'local' }), TEARDOWN_CAP_MS);
        return;
      }
      const signoutApi = createApiClient(
        apiOptions({ getAccessToken: async () => s.accessToken, timeoutMs: TEARDOWN_CAP_MS }),
      );
      await Promise.all([
        capped(() => signoutApi.signOut(), TEARDOWN_CAP_MS),
        // Revokes this session's refresh token on the Supabase side. Scope local: auth-js defaults to global,
        // which would also sign the account out of the phone app.
        capped(() => s.supabase.auth.signOut({ scope: 'local' }), TEARDOWN_CAP_MS),
      ]);
    })();
    teardowns = Promise.all([teardowns, work]);
    return work;
  }

  function endSession(s: Session, reason: SessionEndReason): Promise<void> {
    if (s.ending) return Promise.resolve();
    const work = teardown(s, reason !== 'revoked');
    deps.onSignedOut?.();
    deps.emitSessionEnded(reason);
    return work;
  }

  // ---- profile for the remembered-user card --------------------------------------------------------------------

  async function fetchPhoto(url: string): Promise<string | null> {
    if (!deps.photoToDataUrl) return null;
    const protocol = new URL(url).protocol;
    if (protocol !== 'https:' && protocol !== 'http:') return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PHOTO_CAP_MS);
    try {
      const res = await doFetch(url, { signal: controller.signal });
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_MAX_BYTES) return null;
      return deps.photoToDataUrl(bytes);
    } finally {
      clearTimeout(timer);
    }
  }

  async function profileOf(s: Session): Promise<{ displayName: string; photoDataUrl: string | null }> {
    const fallback = { displayName: s.email ?? '', photoDataUrl: null };
    let me: Awaited<ReturnType<Session['api']['me']>>;
    try {
      me = await s.api.me();
    } catch (error) {
      logFailure('could not read me for the profile', error);
      return fallback;
    }
    const role = defaultRole(rolesAt(me, config.pilotBranchId));
    if (!role) return fallback;
    // The branch entry names the staff member even when the card cannot be read.
    const branchName = me.branches.find((b) => b.branch_id === config.pilotBranchId)?.staff_display_name;
    const named = { displayName: branchName || fallback.displayName, photoDataUrl: null };
    try {
      const card = await s.api.myCard(config.pilotBranchId, role);
      let photoDataUrl: string | null = null;
      if (card.photo && !card.photo_hidden) {
        try {
          photoDataUrl = await fetchPhoto(card.photo.url);
        } catch (error) {
          logFailure('could not fetch the staff photo', error);
        }
      }
      return { displayName: branchName || card.display_name, photoDataUrl };
    } catch (error) {
      logFailure('could not read the staff card', error);
      return named;
    }
  }

  async function rememberSignedInUser(s: Session): Promise<boolean> {
    try {
      const installId = await remembered.installId();
      const device = await s.api.desktopIssueDevice(installId);
      const profile = await profileOf(s);
      await remembered.upsert({ accountId: s.accountId, ...profile }, device.device_token, device.expires_at);
      return true;
    } catch (error) {
      // Signed in all the same; this PC just will not offer a quick sign-in next time.
      logFailure('could not remember the user', error);
      return false;
    }
  }

  async function dropIfUnknown(accountId: string, result: BridgeResult<unknown>): Promise<void> {
    if ('problem' in result && result.problem.status === 401 && result.problem.code === 'DESKTOP_DEVICE_UNKNOWN') {
      await remembered.remove(accountId).catch((error: unknown) => logFailure('could not drop the remembered user', error));
    }
  }

  const challenge = (c: { challenge_id: string; resend_after: string }): DesktopChallenge => ({
    challengeId: c.challenge_id,
    resendAfter: c.resend_after,
  });

  // ---- the service ------------------------------------------------------------------------------------------

  return {
    async signIn(email, password) {
      const supabase = deps.createSupabase(config.supabaseUrl, config.supabasePublishableKey, SUPABASE_CLIENT_OPTIONS);
      const abandon = () => void supabase.auth.stopAutoRefresh().catch(() => {});
      try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          abandon();
          return authFailure(error);
        }
        if (!data.session) {
          abandon();
          return { ok: false, auth: 'no_session' };
        }
        const s = establish(supabase, data.session);
        return { ok: true, data: { accountId: s.accountId } };
      } catch (error) {
        abandon();
        logFailure('password sign-in failed', error);
        return { ok: false, network: true };
      }
    },

    async signUp(email, password) {
      const supabase = deps.createSupabase(config.supabaseUrl, config.supabasePublishableKey, SUPABASE_CLIENT_OPTIONS);
      const abandon = () => void supabase.auth.stopAutoRefresh().catch(() => {});
      try {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) {
          abandon();
          return authFailure(error);
        }
        if (data.session) {
          // The project does not ask for e-mail confirmation: the new account is already signed in.
          // The renderer goes on with this session; a second sign-in would revoke it while replacing it.
          const s = establish(supabase, data.session);
          return { ok: true, data: { checkEmail: false, accountId: s.accountId } };
        }
        abandon();
        return { ok: true, data: { checkEmail: true } };
      } catch (error) {
        abandon();
        logFailure('sign-up failed', error);
        return { ok: false, network: true };
      }
    },

    async resetPassword(email) {
      const supabase = deps.createSupabase(config.supabaseUrl, config.supabasePublishableKey, SUPABASE_CLIENT_OPTIONS);
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email);
        return error ? authFailure(error) : { ok: true, data: null };
      } catch (error) {
        logFailure('password reset failed', error);
        return { ok: false, network: true };
      } finally {
        void supabase.auth.stopAutoRefresh().catch(() => {});
      }
    },

    async startDesktopCode(locale) {
      const s = current;
      if (!s) return unauthenticated();
      const r = await toBridgeResult(() => s.api.desktopStartCode(locale));
      return r.ok ? { ok: true, data: challenge(r.data) } : r;
    },

    async verifyDesktopCode(challengeId, code) {
      const s = current;
      if (!s) return unauthenticated();
      const r = await toBridgeResult(() => s.api.desktopVerifyCode(challengeId, code));
      if (!r.ok) return r;
      deps.onSignedIn?.();
      return { ok: true, data: { remembered: await rememberSignedInUser(s) } };
    },

    remembered: () => toBridgeResult(() => remembered.list()),

    async quickStart(accountId, locale) {
      const token = await remembered.token(accountId).catch(() => null);
      if (!token) return problemResult(401, 'DESKTOP_DEVICE_UNKNOWN');
      const r = await toBridgeResult(() => anonymous.desktopQuickStart(token, locale));
      await dropIfUnknown(accountId, r);
      return r.ok ? { ok: true, data: challenge(r.data) } : r;
    },

    async quickVerify(accountId, challengeId, code) {
      const token = await remembered.token(accountId).catch(() => null);
      if (!token) return problemResult(401, 'DESKTOP_DEVICE_UNKNOWN');
      const r = await toBridgeResult(() => anonymous.desktopQuickSession(token, challengeId, code));
      if (!r.ok) {
        await dropIfUnknown(accountId, r);
        return r;
      }
      const quick = r.data;
      // The old device token is dead on the server by now: keep the new one before anything else can fail.
      try {
        await remembered.replaceToken(accountId, quick.device_token, quick.device_expires_at);
      } catch (error) {
        logFailure('could not store the rotated device token', error);
      }
      const supabase = deps.createSupabase(config.supabaseUrl, config.supabasePublishableKey, SUPABASE_CLIENT_OPTIONS);
      const abandon = () => void supabase.auth.stopAutoRefresh().catch(() => {});
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: quick.access_token,
          refresh_token: quick.refresh_token,
        });
        if (error) {
          abandon();
          return authFailure(error);
        }
        if (!data.session) {
          abandon();
          return { ok: false, auth: 'no_session' };
        }
        establish(supabase, data.session);
        deps.onSignedIn?.();
        return { ok: true, data: null };
      } catch (error) {
        abandon();
        logFailure('quick sign-in could not start the session', error);
        return { ok: false, network: true };
      }
    },

    async forget(accountId) {
      const token = await remembered.token(accountId).catch(() => null);
      try {
        await remembered.remove(accountId);
      } catch (error) {
        logFailure('could not forget the remembered user', error);
        return problemResult(500, 'INTERNAL_ERROR');
      }
      if (token) await capped(() => anonymous.desktopRevokeDevice(token), TEARDOWN_CAP_MS);
      return { ok: true, data: null };
    },

    async signOut() {
      const s = current;
      if (s) await endSession(s, 'signed_out');
      await teardowns;
      return { ok: true, data: null };
    },

    client: () => (current ? (current.api as unknown as ApiClientLike) : null),
    async adoptSession(tokens) {
      const s = current;
      if (!s || s.ending) return false;
      try {
        const { data, error } = tokens ? await s.supabase.auth.setSession(tokens) : await s.supabase.auth.refreshSession();
        if (error || !data.session) return false;
        if (data.session.user.id !== s.accountId) {
          void endSession(s, 'revoked');
          return false;
        }
        s.accessToken = data.session.access_token;
        // The phone step done in this session counts as its desktop code (plan ruling 2), so it is a sign-in too.
        deps.onSignedIn?.();
        // So is remembering this PC. Best effort and never part of the phone result: an account without a staff grant
        // is refused by the server, and rememberSignedInUser swallows that, as it does after the desktop code.
        await rememberSignedInUser(s);
        return true;
      } catch (error) {
        logFailure('adopt session', error);
        return false;
      }
    },
    touch: () => current?.idle.touch(),
    stay: () => current?.idle.stay(),
    setIdleMinutes: (minutes) => current?.idle.setMinutes(minutes),
  };
}
