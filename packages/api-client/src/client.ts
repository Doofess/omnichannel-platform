import { z } from 'zod';
import {
  AdmissionResult,
  AuthConfiguration,
  DeskDecision,
  DeskRequestList,
  DeskRequestOpened,
  DeskRequestWithdrawn,
  Me,
  Notification,
  NotificationRead,
  Ok,
  OkList,
  PhoneChallengeIssued,
  PhoneVerified,
  Preferences,
  Problem,
  type AdmissionCheckBody,
  type DeskApproveBody,
  type DeskRequestBody,
  type InboxQuery,
  type PhoneChallengeBody,
  type PhoneVerifyBody,
  type PreferencesBody,
  type ProblemCode,
  type SignoutBody,
  type SignupProfileBody,
} from '@omni/api-contract';
import { newIdempotencyKey as defaultKey } from './idempotency.js';

export type ActingRole = 'member' | 'trainer' | 'consultant' | 'receptionist' | 'manager';

export interface ApiClientOptions {
  baseUrl: string;
  getAccessToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  newIdempotencyKey?: () => string;
  /**
   * Called with every ApiProblem just before it is thrown, so the app can react to a session that ended (for
   * example UNAUTHENTICATED) from any call without each caller handling it. A throwing hook is ignored.
   */
  onProblem?: (problem: ApiProblem) => void;
  /**
   * Gives up on a request that has not fully answered after this long. A stalled connection never ends on its own
   * on Android. Keep it well above the server's 2.5 s code-issue response floor. Default 30000.
   */
  timeoutMs?: number;
}

export interface Mutation {
  idempotencyKey?: string;
}

export class ApiProblem extends Error {
  status: number;
  code: ProblemCode;
  retryAfterSeconds?: number;
  fieldErrors: { field: string; message: string }[];
  requestId?: string;
  constructor(init: {
    status: number;
    code: string;
    message: string;
    retryAfterSeconds?: number;
    fieldErrors?: { field: string; message: string }[];
    requestId?: string;
  }) {
    super(init.message);
    this.name = 'ApiProblem';
    this.status = init.status;
    this.code = init.code as ProblemCode;
    if (init.retryAfterSeconds !== undefined) this.retryAfterSeconds = init.retryAfterSeconds;
    this.fieldErrors = init.fieldErrors ?? [];
    if (init.requestId !== undefined) this.requestId = init.requestId;
  }
}

/** fetch threw or timed out; safe to retry with the same idempotency key. */
export class ApiNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiNetworkError';
  }
}

interface CallOpts {
  body?: unknown;
  mutation?: Mutation | undefined;
  role?: ActingRole;
  mutating?: boolean;
  query?: string;
}

export function createApiClient(o: ApiClientOptions) {
  const base = o.baseUrl.replace(/\/+$/, '');
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const makeKey = o.newIdempotencyKey ?? defaultKey;
  const timeoutMs = o.timeoutMs ?? 30_000;

  const problem = (init: ConstructorParameters<typeof ApiProblem>[0]): ApiProblem => {
    const p = new ApiProblem(init);
    try {
      o.onProblem?.(p);
    } catch {
      // The caller still gets the problem itself.
    }
    return p;
  };

  async function call(method: string, path: string, schema: z.ZodType, opts: CallOpts = {}): Promise<unknown> {
    const route = `${method} /api/v1${path}`;
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = await o.getAccessToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.role) headers['x-acting-role'] = opts.role;
    if (opts.mutating) headers['idempotency-key'] = opts.mutation?.idempotencyKey ?? makeKey();
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    // One timer covers the whole exchange, body included; every exit below goes through the finally.
    const controller = new AbortController();
    init.signal = controller.signal;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let payload: unknown;
    let res: Response;
    try {
      try {
        res = await doFetch(`${base}/api/v1${path}${opts.query ?? ''}`, init);
      } catch {
        // The cause is dropped on purpose: it must not carry request details.
        throw new ApiNetworkError(`${controller.signal.aborted ? 'Timeout' : 'Network failure'} on ${route}`);
      }
      try {
        payload = await res.json();
      } catch {
        if (controller.signal.aborted) throw new ApiNetworkError(`Timeout on ${route}`);
        payload = undefined;
      }
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const p = Problem.safeParse(payload);
      if (p.success) {
        throw problem({
          status: res.status,
          code: p.data.code,
          message: `${route} failed: ${p.data.code}`,
          ...(p.data.retry_after_seconds !== undefined && { retryAfterSeconds: p.data.retry_after_seconds }),
          fieldErrors: p.data.field_errors ?? [],
          requestId: p.data.request_id,
        });
      }
      throw problem({
        status: res.status,
        code: 'TEMPORARILY_UNAVAILABLE',
        message: `${route} failed with status ${res.status}`,
      });
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) throw new Error(`Contract drift: ${route} returned a body that does not match its schema`);
    return parsed.data;
  }

  const one = async <S extends z.ZodType>(
    method: string,
    path: string,
    schema: S,
    opts?: CallOpts,
  ): Promise<z.output<S>> => ((await call(method, path, Ok(schema), opts)) as { data: z.output<S> }).data;

  const post = <S extends z.ZodType>(path: string, schema: S, body: unknown, m?: Mutation, role?: ActingRole) =>
    one('POST', path, schema, { body, mutation: m, mutating: true, ...(role && { role }) });

  const inboxPath = (b: string, rest: string) => `/branches/${encodeURIComponent(b)}/me/notifications${rest}`;

  return {
    authConfiguration: () => one('GET', '/auth/configuration', AuthConfiguration),
    me: () => one('GET', '/me', Me),
    putSignupProfile: (b: SignupProfileBody, m?: Mutation) =>
      one('PUT', '/me/signup-profile', Preferences, { body: b, mutation: m, mutating: true }),
    patchPreferences: (b: PreferencesBody, m?: Mutation) =>
      one('PATCH', '/me/preferences', Preferences, { body: b, mutation: m, mutating: true }),
    signOut: async (b?: SignoutBody, m?: Mutation): Promise<void> => {
      await call('POST', '/auth/signout', z.unknown(), { body: b ?? {}, mutation: m, mutating: true });
    },
    startPhoneChallenge: (b: PhoneChallengeBody, m?: Mutation) =>
      post('/auth/phone-challenges', PhoneChallengeIssued, b, m),
    verifyPhoneChallenge: (id: string, b: PhoneVerifyBody, m?: Mutation) =>
      post(`/auth/phone-challenges/${encodeURIComponent(id)}/verify`, PhoneVerified, b, m),
    checkAdmission: (b: AdmissionCheckBody, m?: Mutation) => post('/me/admission-checks', AdmissionResult, b, m),
    openDeskRequest: (b: DeskRequestBody, m?: Mutation) => post('/auth/desk-verification', DeskRequestOpened, b, m),
    withdrawDeskRequest: (m?: Mutation) => post('/auth/desk-verification/withdraw', DeskRequestWithdrawn, {}, m),
    listDeskRequests: (branchId: string, role: ActingRole = 'receptionist') =>
      one('GET', `/branches/${encodeURIComponent(branchId)}/desk-verifications`, DeskRequestList, { role }),
    approveDeskRequest: (branchId: string, id: string, b: DeskApproveBody, m?: Mutation, role: ActingRole = 'receptionist') =>
      post(
        `/branches/${encodeURIComponent(branchId)}/desk-verifications/${encodeURIComponent(id)}/approve`,
        DeskDecision,
        b,
        m,
        role,
      ),
    declineDeskRequest: (branchId: string, id: string, m?: Mutation, role: ActingRole = 'receptionist') =>
      post(
        `/branches/${encodeURIComponent(branchId)}/desk-verifications/${encodeURIComponent(id)}/decline`,
        DeskDecision,
        {},
        m,
        role,
      ),
    notifications: async (branchId: string, role: ActingRole, q?: InboxQuery): Promise<OkList<Notification>> => {
      const entries = Object.entries(q ?? {}).filter(([, v]) => v !== undefined) as [string, string][];
      const qs = new URLSearchParams(entries).toString();
      return (await call('GET', inboxPath(branchId, ''), OkList(Notification), {
        role,
        query: qs ? `?${qs}` : '',
      })) as OkList<Notification>;
    },
    notification: (branchId: string, role: ActingRole, id: string) =>
      one('GET', inboxPath(branchId, `/${encodeURIComponent(id)}`), Notification, { role }),
    markNotificationRead: (branchId: string, role: ActingRole, id: string, m?: Mutation) =>
      post(inboxPath(branchId, `/${encodeURIComponent(id)}/read`), NotificationRead, undefined, m, role),
  };
}
