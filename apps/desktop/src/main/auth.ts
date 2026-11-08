import { randomUUID } from 'node:crypto';
import { createApiClient, type ApiClientOptions } from '@omni/api-client';
import { defaultRole, rolesAt } from '@omni/client-core/roles';
import type {
  BridgeResult,
  DeskState,
  DeskTicket,
  DesktopChallenge,
  RememberedUser,
  SessionEndReason,
  SignUpResult,
} from '../shared/bridge';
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
  /** Asks for a WhatsApp code for a phone number. A lost answer is retried with the same Idempotency-Key. */
  signInStart(phoneE164: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  /** Checks the code; on success this PC is remembered and the session is open. Tokens stay in main. */
  signInVerify(challengeId: string, code: string): Promise<BridgeResult<{ accountId: string }>>;
  /** Opens a reception sign-in request for a phone number; the ticket stays in main memory. */
  deskOpen(phoneE164: string): Promise<BridgeResult<DeskTicket>>;
  /** One poll of the open request (concurrent calls share one request). Approval signs this PC in. */
  deskStatus(): Promise<BridgeResult<DeskState>>;
  deskWithdraw(): Promise<BridgeResult<null>>;
  startDesktopCode(locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  verifyDesktopCode(challengeId: string, code: string): Promise<BridgeResult<{ remembered: boolean }>>;
  remembered(): Promise<BridgeResult<RememberedUser[]>>;
  quickStart(accountId: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  quickVerify(accountId: string, challengeId: string, code: string): Promise<BridgeResult<null>>;
  /**
   * Signs in a remembered tile with its PIN. The server rotates the device token, which is stored before the session
   * opens. A wrong PIN reports `attemptsLeft`; `DESKTOP_CODE_REQUIRED` and `PIN_NOT_SET` pass through untouched.
   */
  pinSignIn(accountId: string, pin: string): Promise<BridgeResult<null>>;
  /** Sets the PIN of the signed-in person. The PIN is never kept here. */
  setPin(pin: string): Promise<BridgeResult<null>>;
  /** Changes the PIN with the current one. A wrong current PIN is a problem, never the end of the session. */
  changePin(currentPin: string, pin: string): Promise<BridgeResult<null>>;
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
  /** The phone this session signed in with (code or reception); null for the older email paths. */
  phone: string | null;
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

  function establish(supabase: SupabaseLike, session: SessionLike, phone: string | null = null): Session {
    const previous = current;
    const s = {
      supabase,
      accountId: session.user.id,
      phone,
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

  /**
   * A name for a tile that has none yet: `••• ` and the last four digits, so a shared PC never shows a whole number.
   * Never the session's email, which for a phone account is a placeholder.
   */
  const maskedPhone = (phone: string | null | undefined): string => {
    const digits = (phone ?? '').replace(/\D/g, '');
    return digits.length > 0 ? `••• ${digits.slice(-4)}` : '';
  };

  /**
   * The name and photo for a tile. `complete` is false when a read threw (me, the card or the photo fetch), so the
   * caller can tell a degraded profile from a genuine answer; no role at the branch and a hidden photo are genuine.
   */
  type Profile = { displayName: string; photoDataUrl: string | null; complete: boolean };
  /** The part of a profile that is stored: the `complete` flag never reaches the record. */
  const stored = ({ displayName, photoDataUrl }: Profile) => ({ displayName, photoDataUrl });

  async function profileOf(s: Session): Promise<Profile> {
    let me: Awaited<ReturnType<Session['api']['me']>>;
    try {
      me = await s.api.me();
    } catch (error) {
      logFailure('could not read me for the profile', error);
      return { displayName: maskedPhone(s.phone), photoDataUrl: null, complete: false };
    }
    const fallback = { displayName: maskedPhone(s.phone ?? me.verified_phone_e164), photoDataUrl: null, complete: true };
    const role = defaultRole(rolesAt(me, config.pilotBranchId));
    if (!role) return fallback;
    // The branch entry names the staff member even when the card cannot be read.
    const branchName = me.branches.find((b) => b.branch_id === config.pilotBranchId)?.staff_display_name;
    const named = { displayName: branchName || fallback.displayName, photoDataUrl: null, complete: false };
    try {
      const card = await s.api.myCard(config.pilotBranchId, role);
      let photoDataUrl: string | null = null;
      let complete = true;
      if (card.photo && !card.photo_hidden) {
        try {
          photoDataUrl = await fetchPhoto(card.photo.url);
        } catch (error) {
          logFailure('could not fetch the staff photo', error);
        }
        // A visible photo that gave no picture (thrown, an error answer, an unusable body) is a failed read, not a removal.
        complete = photoDataUrl !== null;
      }
      return { displayName: branchName || card.display_name, photoDataUrl, complete };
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
      await remembered.upsert({ accountId: s.accountId, ...stored(profile) }, device.device_token, device.expires_at);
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

  // ---- phone code and reception sign-in ------------------------------------------------------------------------

  /** The Idempotency-Key of the code request that got no answer, kept to retry that same request (ruling 8). */
  let pendingKey: { phone: string; locale: 'he' | 'en'; key: string } | null = null;
  /** The phone each live challenge was asked for: it names the tile until the profile is known. */
  const challengePhones = new Map<string, string>();
  const MAX_CHALLENGES = 8;
  /** The reception request this PC opened. Memory only: it does not survive closing the app. */
  let ticket: { pickupToken: string; phone: string } | null = null;
  /** Bumped by every withdraw: an open that answers after it was bumped belongs to a request nobody wants. */
  let ticketGeneration = 0;
  /** The poll that is out, shared by concurrent callers of the same ticket only. */
  let inflight: { ticket: { pickupToken: string; phone: string }; poll: Promise<BridgeResult<DeskState>> } | null = null;

  /** A status that decided nothing whatever the body says: a server error, a gateway timeout or a throttle (any code). */
  const isTransient = (status: number): boolean => status >= 500 || status === 408 || status === 429;

  /** A failure that decided nothing: the same request may be sent again. */
  const isUndecided = (r: BridgeResult<unknown>): boolean =>
    !r.ok && ('network' in r || ('problem' in r && isTransient(r.problem.status)));

  /**
   * The device token comes first: the server has issued it and it is the only copy, so it is stored (under a
   * placeholder name) before the session is touched. Then the session opens and the tile gets its real name.
   */
  async function finishSignIn(
    accountId: string,
    tokens: { access_token: string; refresh_token: string },
    device: { device_token: string; expires_at: string } | undefined,
    phone: string | null,
  ): Promise<BridgeResult<{ accountId: string }>> {
    if (device) {
      try {
        await remembered.upsert(
          { accountId, displayName: maskedPhone(phone), photoDataUrl: null },
          device.device_token,
          device.expires_at,
        );
      } catch (error) {
        logFailure('could not remember this PC', error);
      }
    }
    const started = await startSession(tokens, phone);
    if ('ok' in started) return started;
    if (device) await renameTile(started, accountId, device);
    return { ok: true, data: { accountId: started.accountId } };
  }

  /** Opens the Supabase session for tokens the server issued and makes it the current one. Failures carry no secret. */
  async function startSession(
    tokens: { access_token: string; refresh_token: string },
    phone: string | null,
  ): Promise<Session | BridgeResult<never>> {
    const supabase = deps.createSupabase(config.supabaseUrl, config.supabasePublishableKey, SUPABASE_CLIENT_OPTIONS);
    const abandon = () => void supabase.auth.stopAutoRefresh().catch(() => {});
    let s: Session;
    try {
      const { data, error } = await supabase.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });
      if (error) {
        abandon();
        return authFailure(error);
      }
      if (!data.session) {
        abandon();
        return { ok: false, auth: 'no_session' };
      }
      s = establish(supabase, data.session, phone);
    } catch (error) {
      abandon();
      logFailure('sign-in could not start the session', error);
      return { ok: false, network: true };
    }
    deps.onSignedIn?.();
    return s;
  }

  /**
   * Names the remembered tile from the profile once the session is open; best effort, the token is already kept.
   * `placeholder`: the tile holds a masked-phone name (code verify, desk claim), so even a degraded profile is no
   * worse. `refresh`: the tile may already hold a good name and photo (PIN sign-in), so only a complete profile
   * replaces it.
   */
  async function renameTile(
    s: Session,
    accountId: string,
    device: { device_token: string; expires_at: string },
    mode: 'placeholder' | 'refresh' = 'placeholder',
  ): Promise<void> {
    try {
      const profile = await profileOf(s);
      if (mode === 'refresh' && !profile.complete) return;
      if (profile.displayName) {
        await remembered.upsert({ accountId, ...stored(profile) }, device.device_token, device.expires_at);
      }
    } catch (error) {
      logFailure('could not name the remembered user', error);
    }
  }

  /** Withdraws the open reception request, if any. Never waits longer than the teardown cap and never throws. */
  async function withdrawTicket(): Promise<void> {
    // Every withdraw supersedes the opens still in flight: their request has no ticket to be found by yet.
    ticketGeneration += 1;
    const t = ticket;
    ticket = null;
    if (t) await capped(() => anonymous.deskSignInWithdraw(t.pickupToken), TEARDOWN_CAP_MS);
  }

  /**
   * An approval that landed after its request was withdrawn, replaced or signed out of: the server has already minted a
   * session and a device for it, so both are revoked (best effort, capped) and nothing here is signed in or remembered.
   */
  function discardLateApproval(tokens: { access_token: string } | undefined, device: { device_token: string } | undefined) {
    if (tokens) {
      const late = createApiClient(apiOptions({ getAccessToken: async () => tokens.access_token, timeoutMs: TEARDOWN_CAP_MS }));
      teardowns = Promise.all([teardowns, capped(() => late.signOut(), TEARDOWN_CAP_MS)]);
    }
    if (device) {
      teardowns = Promise.all([teardowns, capped(() => anonymous.desktopRevokeDevice(device.device_token), TEARDOWN_CAP_MS)]);
    }
  }

  async function pollDesk(t: { pickupToken: string; phone: string }): Promise<BridgeResult<DeskState>> {
    // A newer request may have replaced this one while the poll was out: only clear our own.
    const clear = () => {
      if (ticket === t) ticket = null;
    };
    const r = await toBridgeResult(() => anonymous.deskSignInStatus(t.pickupToken));
    // Withdrawn, replaced or signed out of while the poll was out: whatever the answer, this request is over here.
    if (ticket !== t) {
      if (r.ok && r.data.state === 'approved') discardLateApproval(r.data.session, r.data.device);
      return { ok: true, data: { state: 'withdrawn' } };
    }
    if (!r.ok) {
      if ('problem' in r) {
        const { status } = r.problem;
        if (status >= 400 && status < 500 && !isTransient(status)) clear();
      }
      return r;
    }
    const answer = r.data;
    switch (answer.state) {
      case 'approved': {
        clear();
        if (!answer.session || !answer.account_id) return problemResult(500, 'INTERNAL_ERROR');
        const done = await finishSignIn(answer.account_id, answer.session, answer.device, t.phone);
        return done.ok ? { ok: true, data: { state: 'signed_in', accountId: done.data.accountId } } : done;
      }
      case 'claimed':
        clear();
        return { ok: true, data: { state: 'closed' } };
      case 'declined':
      case 'withdrawn':
      case 'expired':
        clear();
        return { ok: true, data: { state: answer.state } };
      default:
        return { ok: true, data: { state: 'open' } };
    }
  }

  // ---- the service ------------------------------------------------------------------------------------------

  return {
    async signInStart(phoneE164, locale) {
      // The body carries the locale too: the server refuses a reused key with a different body.
      const key = pendingKey?.phone === phoneE164 && pendingKey.locale === locale ? pendingKey.key : randomUUID();
      pendingKey = { phone: phoneE164, locale, key };
      const r = await toBridgeResult(async () =>
        anonymous.signInStartCode(
          { phone_e164: phoneE164, install_id: await remembered.installId(), locale, client: 'windows' },
          { idempotencyKey: key },
        ),
      );
      if (!isUndecided(r)) pendingKey = null;
      if (!r.ok) return r;
      challengePhones.set(r.data.challenge_id, phoneE164);
      while (challengePhones.size > MAX_CHALLENGES) {
        const oldest = challengePhones.keys().next();
        if (oldest.done) break;
        challengePhones.delete(oldest.value);
      }
      return { ok: true, data: challenge(r.data) };
    },

    async signInVerify(challengeId, code) {
      const r = await toBridgeResult(async () =>
        anonymous.signInVerify(challengeId, { code, install_id: await remembered.installId() }),
      );
      if (!r.ok) return r;
      const phone = challengePhones.get(challengeId) ?? null;
      challengePhones.delete(challengeId);
      return finishSignIn(r.data.account_id, r.data.session, r.data.device, phone);
    },

    async deskOpen(phoneE164) {
      await withdrawTicket();
      const generation = ticketGeneration;
      const r = await toBridgeResult(async () =>
        anonymous.deskSignInOpen({
          branch_id: config.pilotBranchId,
          phone_e164: phoneE164,
          install_id: await remembered.installId(),
          client: 'windows',
        }),
      );
      if (!r.ok) return r;
      if (generation !== ticketGeneration) {
        // A withdraw, a sign-out or a newer open came in while this one was out: its request is withdrawn at once,
        // so it does not stay in reception's list.
        const orphan = r.data.pickup_token;
        teardowns = Promise.all([teardowns, capped(() => anonymous.deskSignInWithdraw(orphan), TEARDOWN_CAP_MS)]);
        return problemResult(409, 'DESK_REQUEST_CLOSED');
      }
      ticket = { pickupToken: r.data.pickup_token, phone: phoneE164 };
      return { ok: true, data: { reference: r.data.reference, expiresAt: r.data.expires_at } };
    },

    async deskStatus() {
      const t = ticket;
      if (!t) return { ok: true, data: { state: 'none' } };
      if (inflight?.ticket !== t) {
        const out = {
          ticket: t,
          poll: pollDesk(t).finally(() => {
            if (inflight === out) inflight = null;
          }),
        };
        inflight = out;
      }
      return inflight.poll;
    },

    async deskWithdraw() {
      await withdrawTicket();
      return { ok: true, data: null };
    },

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

    async pinSignIn(accountId, pin) {
      const token = await remembered.token(accountId).catch(() => null);
      if (!token) return problemResult(401, 'DESKTOP_DEVICE_UNKNOWN');
      const r = await toBridgeResult(() => anonymous.desktopPinSession(token, pin));
      if (!r.ok) {
        await dropIfUnknown(accountId, r);
        return r;
      }
      const issued = { device_token: r.data.device_token, expires_at: r.data.device_expires_at };
      // The old device token is dead on the server by now: keep the new one before anything else can fail (ruling 16).
      try {
        await remembered.replaceToken(accountId, issued.device_token, issued.expires_at);
      } catch (error) {
        logFailure('could not store the rotated device token', error);
      }
      const started = await startSession({ access_token: r.data.access_token, refresh_token: r.data.refresh_token }, null);
      if ('ok' in started) return started;
      await renameTile(started, accountId, issued, 'refresh');
      return { ok: true, data: null };
    },

    async setPin(pin) {
      const s = current;
      if (!s) return unauthenticated();
      const r = await toBridgeResult(() => s.api.desktopSetPin(pin));
      return r.ok ? { ok: true, data: null } : r;
    },

    async changePin(currentPin, pin) {
      const s = current;
      if (!s) return unauthenticated();
      const r = await toBridgeResult(() => s.api.desktopChangePin(currentPin, pin));
      return r.ok ? { ok: true, data: null } : r;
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
      // The withdraw runs beside the session teardown, so the two caps do not add up when the network is down.
      const withdrawn = withdrawTicket();
      if (s) await endSession(s, 'signed_out');
      await withdrawn;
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
