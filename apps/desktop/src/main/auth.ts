import { randomUUID } from 'node:crypto';
import { createApiClient, type ApiClientOptions } from '@omni/api-client';
import type { Me } from '@omni/api-contract';
import { branchOptions, defaultRole, rolesAt, STAFF_ORDER } from '@omni/client-core/roles';
import type {
  BranchEndReason,
  BridgeResult,
  DeskState,
  DeskTicket,
  DesktopChallenge,
  RememberedUser,
  SessionEndReason,
} from '../shared/bridge';
import { problemResult, toBridgeResult, type ApiClientLike } from './api-bridge';
import { createIdleMonitor, type IdleMonitor, type PowerLike } from './idle';
import type { RememberedStore } from './remembered';

/** Teardown requests (sign-out, revoke, photo) give up after this long, so quitting never hangs on the network. */
export const TEARDOWN_CAP_MS = 3000;
const PHOTO_CAP_MS = 5000;
const PHOTO_MAX_BYTES = 5_000_000;
/** The tile's branch read gives up after this long: a sign-in waits for the tile, never for a slow branch page. */
const BRANCH_CAP_MS = 5000;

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
    setSession(tokens: { access_token: string; refresh_token: string }): Promise<SessionResponse>;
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
  /** The branch in use ended but the session stays: the person has another usable staff branch. */
  emitBranchEnded(reason: BranchEndReason): void;
  /** A branch was chosen for the session (after the tile was written). */
  onBranchChosen?(branchId: string): void;
  /** The branch in use was left because it ended; the session stays with no branch chosen. */
  onBranchLeft?(): void;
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
  /** Asks for a WhatsApp code for a phone number. A lost answer is retried with the same Idempotency-Key. */
  signInStart(phoneE164: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  /** Checks the code; on success this PC is remembered and the session is open. Tokens stay in main. */
  signInVerify(challengeId: string, code: string): Promise<BridgeResult<{ accountId: string }>>;
  /** Opens a reception sign-in request for a phone number; the ticket stays in main memory. */
  deskOpen(phoneE164: string): Promise<BridgeResult<DeskTicket>>;
  /** One poll of the open request (concurrent calls share one request). Approval signs this PC in. */
  deskStatus(): Promise<BridgeResult<DeskState>>;
  deskWithdraw(): Promise<BridgeResult<null>>;
  remembered(): Promise<BridgeResult<RememberedUser[]>>;
  quickStart(accountId: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
  quickVerify(accountId: string, challengeId: string, code: string): Promise<BridgeResult<null>>;
  /**
   * Signs in a remembered tile with its PIN. The server rotates the device token, which is stored before the session
   * opens. A wrong PIN reports `attemptsLeft`; `DESKTOP_CODE_REQUIRED` and `PIN_NOT_SET` pass through untouched.
   */
  pinSignIn(accountId: string, pin: string): Promise<BridgeResult<null>>;
  /**
   * Chooses the branch this session works in. It must be a usable staff branch in `/me`; a refused choice keeps the
   * session: 403 BRANCH_SIGNED_OUT, STAFF_ACCESS_OFF, or STAFF_GRANT_REQUIRED for a branch that is not listed.
   */
  chooseBranch(branchId: string): Promise<BridgeResult<null>>;
  /** The branch the signed-in session works in; null until one is chosen. */
  branch(): string | null;
  /** Sets the PIN of the signed-in person. The PIN is never kept here. */
  setPin(pin: string): Promise<BridgeResult<null>>;
  /** Changes the PIN with the current one. A wrong current PIN is a problem, never the end of the session. */
  changePin(currentPin: string, pin: string): Promise<BridgeResult<null>>;
  forget(accountId: string): Promise<BridgeResult<null>>;
  /** Ends the signed-in session (if any) and resolves when the server side is done or 3 s have passed. */
  signOut(): Promise<BridgeResult<null>>;
  /** The API client of the signed-in session, for the API bridge. Null when nobody is signed in. */
  client(): ApiClientLike | null;
  touch(): void;
  stay(): void;
  setIdleMinutes(minutes: number): void;
}

type ApiClient = ReturnType<typeof createApiClient>;

interface Session {
  supabase: SupabaseLike;
  api: ApiClient;
  accountId: string;
  /** The phone this session signed in with (code or reception); null after a PIN sign-in. */
  phone: string | null;
  /** Latest access token, kept only so sign-out can still authenticate when the network is slow. */
  accessToken: string;
  idle: IdleMonitor;
  unsubscribe: () => void;
  ending: boolean;
  /** The branch this session works in: null after every sign-in until one is chosen. */
  branchId: string | null;
  /** The tile's last-used branch, read when the tile is named; it names the "code required" mark before a choice. */
  lastBranchId: string | null;
  /** The `/me` read without the wrapper's checks, for the branch checks themselves. */
  readMe: ApiClient['me'];
  /** The branch check that is running; a second refusal during it joins it. */
  resolving: Promise<void> | null;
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
  /**
   * `${accountId}|${branchId}` of each branch a manager signed a person out of since this PC last proved them with a
   * WhatsApp code. Memory only: the server decides (a PIN session still shows `signed_out`), so a restart costs one
   * more PIN try that ends at once and sets the mark again. While the mark of the tile's branch is set, the PIN is not
   * sent: the PIN screen leads on to the code step. A PIN never clears a mark; a code, reception or a quick code does.
   */
  const codeRequired = new Set<string>();
  const markOf = (accountId: string, branchId: string) => `${accountId}|${branchId}`;
  const clearMarks = (accountId: string) => {
    for (const key of [...codeRequired]) if (key.startsWith(`${accountId}|`)) codeRequired.delete(key);
  };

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

  /** `proved`: a WhatsApp code, reception or a quick code was proved for this session (a PIN proves nothing new). */
  function establish(supabase: SupabaseLike, session: SessionLike, phone: string | null, opts: { proved: boolean }): Session {
    const previous = current;
    const s = {
      supabase,
      accountId: session.user.id,
      phone,
      accessToken: session.access_token,
      ending: false,
      branchId: null,
      lastBranchId: null,
      resolving: null,
    } as unknown as Session;
    s.api = createApiClient(
      apiOptions({
        getAccessToken: async () => {
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        },
        onProblem: (p) => {
          if (p.status === 401 && p.code === 'SESSION_REVOKED') void endSession(s, 'revoked');
          // D499: access to a branch is off. S03: a manager signed this person out of a branch. The answer does not say
          // which branch, so branchGone reads /me: the session ends only when no usable staff branch is left (the device,
          // the PIN and the tile stay), and a late answer about a branch left before changes nothing.
          if (p.status === 403 && p.code === 'STAFF_ACCESS_OFF') void branchGone(s, 'access_off');
          if (p.status === 403 && p.code === 'BRANCH_SIGNED_OUT') void branchGone(s, 'branch_signed_out');
        },
      }),
    );
    // A /me read that flags the branch in use as off ends it the same way (sign-in, unlock and every refresh read it).
    // Windows has no member side, so an off entry always means no way in here.
    const readMe = s.api.me;
    s.readMe = readMe;
    s.api.me = async (...args) => {
      const m = await readMe(...args);
      if (s.branchId !== null) {
        const here = m.branches.find((b) => b.branch_id === s.branchId);
        // Access off wins over a sign-out of the branch (the server answers the same way).
        if (here?.staff_access_off === true) void branchGone(s, 'access_off');
        else if (here?.signed_out === true) void branchGone(s, 'branch_signed_out');
      } else {
        // No branch chosen yet: the session ends only when no usable staff branch is left and a listed one is off or signed out.
        const options = branchOptions(m, { staffOnly: true });
        if (!options.some((o) => o.state === 'usable')) {
          if (options.some((o) => o.state === 'access_off')) void endSession(s, 'access_off');
          else if (options.some((o) => o.state === 'signed_out')) void endSession(s, 'branch_signed_out');
        }
      }
      return m;
    };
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
    // A code, reception or a quick code was proved: the account's marks go. A PIN proves nothing new and leaves them. The
    // replaced session below is already ending, so a late answer of it cannot set one again.
    if (opts.proved) clearMarks(s.accountId);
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

  /**
   * A refusal or a `/me` flag says the branch in use is gone (`access_off` or `branch_signed_out`). The session's own
   * branch is read again first: when it is usable there, this was a late answer about a branch left before and nothing
   * changes. When another usable staff branch exists the session stays with no branch chosen and the renderer is told;
   * otherwise, or when the read fails, the session ends.
   */
  function branchGone(s: Session, reason: BranchEndReason): Promise<void> {
    if (s.ending) return Promise.resolve();
    // Refusals of the re-read itself, and of other calls meanwhile, join the check that is running.
    if (s.resolving) return s.resolving;
    const run: Promise<void> = (async () => {
      let me: Me;
      try {
        me = await s.readMe();
      } catch {
        if (!s.ending) void endSession(s, reason);
        return;
      }
      if (s.ending) return;
      const usable = branchOptions(me, { staffOnly: true })
        .filter((o) => o.state === 'usable')
        .map((o) => o.branchId);
      if (s.branchId !== null && usable.includes(s.branchId)) return;
      if (usable.length === 0) {
        void endSession(s, reason);
        return;
      }
      // With no branch chosen there is nothing to leave.
      if (s.branchId === null) return;
      s.branchId = null;
      deps.onBranchLeft?.();
      deps.emitBranchEnded(reason);
    })().finally(() => {
      if (s.resolving === run) s.resolving = null;
    });
    s.resolving = run;
    return run;
  }

  function endSession(s: Session, reason: SessionEndReason): Promise<void> {
    if (s.ending) return Promise.resolve();
    // The branch the person was in, else the tile's last one, else the build's: the one this PC's PIN would open.
    if (reason === 'branch_signed_out') codeRequired.add(markOf(s.accountId, s.branchId ?? s.lastBranchId ?? config.pilotBranchId));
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
  type Profile = {
    displayName: string;
    photoDataUrl: string | null;
    complete: boolean;
    /** The branch's names: null with no role there, undefined when the read failed (the record keeps its own). */
    branchNameHe?: string | null | undefined;
    branchNameEn?: string | null | undefined;
    /** The staff roles at the branch and the person's form of address; undefined when the read failed (D457). */
    staffRoles?: string[] | undefined;
    formOfAddress?: RememberedUser['formOfAddress'] | undefined;
  };
  /** The part of a profile that is stored: the `complete` flag never reaches the record. */
  const stored = ({ displayName, photoDataUrl, branchNameHe, branchNameEn, staffRoles, formOfAddress }: Profile) => ({
    displayName,
    photoDataUrl,
    branchNameHe,
    branchNameEn,
    staffRoles,
    formOfAddress,
  });

  type BranchNames = { branchNameHe?: string | null; branchNameEn?: string | null };

  /**
   * The branch's Hebrew and English names from the public branch page; a blank name is null. A failed read, or
   * none within [BRANCH_CAP_MS], gives no names, so the record keeps its own. Never rejects.
   */
  async function branchNamesOf(s: Session, branchId: string): Promise<BranchNames> {
    const read = async (): Promise<BranchNames> => {
      try {
        const branch = await s.api.publicBranch(branchId);
        const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
        return { branchNameHe: clean(branch.name_he), branchNameEn: clean(branch.name_en) };
      } catch (error) {
        logFailure('could not read the branch name', error);
        return {};
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const capped = new Promise<BranchNames>((resolve) => {
      timer = setTimeout(() => resolve({}), BRANCH_CAP_MS);
    });
    try {
      return await Promise.race([read(), capped]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The tile's profile as it reads at `branchId`: the names and roles there, the person's name and photo. */
  async function profileOf(s: Session, branchId: string): Promise<Profile> {
    let me: Awaited<ReturnType<Session['api']['me']>>;
    try {
      me = await s.api.me();
    } catch (error) {
      logFailure('could not read me for the profile', error);
      return { displayName: maskedPhone(s.phone), photoDataUrl: null, complete: false };
    }
    const fallback = { displayName: maskedPhone(s.phone ?? me.verified_phone_e164), photoDataUrl: null, complete: true };
    const held = rolesAt(me, branchId);
    const role = defaultRole(held);
    const who = {
      staffRoles: STAFF_ORDER.filter((r) => held.includes(r)) as string[],
      formOfAddress: (me.form_of_address ?? null) as RememberedUser['formOfAddress'],
    };
    if (!role) return { ...fallback, branchNameHe: null, branchNameEn: null, ...who };
    // Read beside the card and the photo: it adds no wait when the branch page answers first, but a branch page slower
    // than the card and photo holds the sign-in for up to BRANCH_CAP_MS.
    const namesRead = branchNamesOf(s, branchId);
    // The branch entry names the staff member even when the card cannot be read.
    const branchName = me.branches.find((b) => b.branch_id === branchId)?.staff_display_name;
    try {
      const card = await s.api.myCard(branchId, role);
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
      return { displayName: branchName || card.display_name, photoDataUrl, complete, ...who, ...(await namesRead) };
    } catch (error) {
      logFailure('could not read the staff card', error);
      return { displayName: branchName || fallback.displayName, photoDataUrl: null, complete: false, ...who, ...(await namesRead) };
    }
  }

  async function dropIfUnknown(accountId: string, result: BridgeResult<unknown>): Promise<void> {
    if ('problem' in result && result.problem.status === 401 && result.problem.code === 'DESKTOP_DEVICE_UNKNOWN') {
      await remembered.remove(accountId).catch((error: unknown) => logFailure('could not drop the remembered user', error));
    }
  }

  const challenge = (c: { challenge_id: string; resend_after: string; expires_at?: string }): DesktopChallenge => ({
    challengeId: c.challenge_id,
    resendAfter: c.resend_after,
    ...(c.expires_at ? { expiresAt: c.expires_at } : {}),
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
   * `wanted`: asked once the tile is named; false means nobody waits for this session any more (a reception request
   * withdrawn, replaced or signed out of while its approval was completed), and the session ends quietly here.
   */
  async function finishSignIn(
    accountId: string,
    tokens: { access_token: string; refresh_token: string },
    device: { device_token: string; expires_at: string } | undefined,
    phone: string | null,
    wanted?: () => boolean,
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
    // A code or a reception approval proves the person: the account's marks go.
    const started = await startSession(tokens, phone, true);
    if ('ok' in started) return started;
    if (device) await renameTile(started, accountId, device);
    if (wanted && !wanted()) {
      // The tile stays (the person was proved); the session closes, here and on the server, without a notice.
      if (current === started) deps.onSignedOut?.();
      void teardown(started, true);
    }
    return { ok: true, data: { accountId: started.accountId } };
  }

  /** Opens the Supabase session for tokens the server issued and makes it the current one. Failures carry no secret. */
  async function startSession(
    tokens: { access_token: string; refresh_token: string },
    phone: string | null,
    proved: boolean,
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
      s = establish(supabase, data.session, phone, { proved });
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
      // The tile names the branch the person last worked in; the session's own branch wins once one is chosen.
      const kept = (await remembered.list()).find((u) => u.accountId === accountId);
      s.lastBranchId = kept?.lastBranchId ?? null;
      const profile = await profileOf(s, s.branchId ?? s.lastBranchId ?? config.pilotBranchId);
      if (mode === 'refresh' && !profile.complete) {
        // A partial read keeps the stored name and photo but still writes what it did read (undefined keeps the stored value).
        if (!kept) return;
        await remembered.upsert(
          { accountId, ...stored(profile), displayName: kept.displayName, photoDataUrl: kept.photoDataUrl },
          device.device_token,
          device.expires_at,
        );
        return;
      }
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
        // A withdraw, a sign-out or a new request may still come in while the approval is completed.
        const generation = ticketGeneration;
        const stillWanted = () => generation === ticketGeneration;
        const done = await finishSignIn(answer.account_id, answer.session, answer.device, t.phone, stillWanted);
        if (!stillWanted()) return { ok: true, data: { state: 'withdrawn' } };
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

    remembered: () => toBridgeResult(() => remembered.list()),

    async quickStart(accountId, locale) {
      const token = await remembered.token(accountId).catch(() => null);
      if (!token) return problemResult(401, 'DESKTOP_DEVICE_UNKNOWN');
      const r = await toBridgeResult(() => anonymous.desktopQuickStart(token, locale));
      await dropIfUnknown(accountId, r);
      // D499: every branch the person works in is off and no code was sent. Like the PIN unlock: no session to end, the tile, PIN and device stay.
      if (!r.ok && 'problem' in r && r.problem.status === 403 && r.problem.code === 'STAFF_ACCESS_OFF') deps.emitSessionEnded('access_off');
      return r.ok ? { ok: true, data: challenge(r.data) } : r;
    },

    async quickVerify(accountId, challengeId, code) {
      const token = await remembered.token(accountId).catch(() => null);
      if (!token) return problemResult(401, 'DESKTOP_DEVICE_UNKNOWN');
      const r = await toBridgeResult(() => anonymous.desktopQuickSession(token, challengeId, code));
      if (!r.ok) {
        await dropIfUnknown(accountId, r);
        if ('problem' in r && r.problem.status === 403 && r.problem.code === 'STAFF_ACCESS_OFF') deps.emitSessionEnded('access_off');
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
        const started = establish(supabase, data.session, null, { proved: true });
        deps.onSignedIn?.();
        // Like the PIN sign-in: the tile follows the profile once the session is open (never fails the sign-in).
        await renameTile(started, accountId, { device_token: quick.device_token, expires_at: quick.device_expires_at }, 'refresh');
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
      // S03: signed out of the tile's branch (the last one worked in, else the build's), so this PC needs a new WhatsApp
      // code first; the PIN stays and is not sent. A mark for another branch does not stop it.
      const tileBranch = (await remembered.list().catch(() => [])).find((u) => u.accountId === accountId)?.lastBranchId;
      const mark = markOf(accountId, tileBranch ?? config.pilotBranchId);
      if (codeRequired.has(mark)) return problemResult(403, 'BRANCH_SIGNED_OUT');
      const r = await toBridgeResult(() => anonymous.desktopPinSession(token, pin));
      if (!r.ok) {
        await dropIfUnknown(accountId, r);
        // D499: every branch the person works in is off. There is no session to end; the tile, the PIN and the device stay.
        if ('problem' in r && r.problem.status === 403 && r.problem.code === 'STAFF_ACCESS_OFF') deps.emitSessionEnded('access_off');
        return r;
      }
      const issued = { device_token: r.data.device_token, expires_at: r.data.device_expires_at };
      // The old device token is dead on the server by now: keep the new one before anything else can fail (ruling 16).
      try {
        await remembered.replaceToken(accountId, issued.device_token, issued.expires_at);
      } catch (error) {
        logFailure('could not store the rotated device token', error);
      }
      const started = await startSession({ access_token: r.data.access_token, refresh_token: r.data.refresh_token }, null, false);
      if ('ok' in started) return started;
      await renameTile(started, accountId, issued, 'refresh');
      // The profile read showed the sign-out and ended the session already (the end event is out): the PIN screen gets the
      // refusal, so it leads on to the code step instead of opening a session that is gone.
      if (codeRequired.has(mark)) return problemResult(403, 'BRANCH_SIGNED_OUT');
      return { ok: true, data: null };
    },

    async chooseBranch(branchId) {
      const s = current;
      if (!s) return unauthenticated();
      const read = await toBridgeResult(() => s.api.me());
      if (!read.ok) return read;
      // The session was replaced or ended while /me was out: the choice belongs to nobody.
      if (s.ending || current !== s) return unauthenticated();
      const option = branchOptions(read.data, { staffOnly: true }).find((o) => o.branchId === branchId);
      if (!option) return problemResult(403, 'STAFF_GRANT_REQUIRED');
      if (option.state === 'signed_out') return problemResult(403, 'BRANCH_SIGNED_OUT');
      if (option.state === 'access_off') return problemResult(403, 'STAFF_ACCESS_OFF');
      s.branchId = branchId;
      s.lastBranchId = branchId;
      // The tile follows the branch: its last-used branch, that branch's names and the staff roles held there. Best effort.
      try {
        const names = await branchNamesOf(s, branchId);
        await remembered.setBranch(s.accountId, {
          lastBranchId: branchId,
          ...names,
          staffRoles: STAFF_ORDER.filter((r) => option.roles.includes(r)) as string[],
        });
      } catch (error) {
        logFailure('could not remember the chosen branch', error);
      }
      if (s.ending || current !== s) return unauthenticated();
      // Another choice or a branch end came in while the tile was written: that one decides.
      if (s.branchId === branchId) deps.onBranchChosen?.(branchId);
      return { ok: true, data: null };
    },

    branch: () => current?.branchId ?? null,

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
    touch: () => current?.idle.touch(),
    stay: () => current?.idle.stay(),
    setIdleMinutes: (minutes) => current?.idle.setMinutes(minutes),
  };
}
