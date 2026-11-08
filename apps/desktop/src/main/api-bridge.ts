import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { ALLOWED_METHODS, type BridgeProblem, type BridgeResult } from '../shared/bridge';

const ALLOWED: ReadonlySet<string> = new Set(ALLOWED_METHODS);

export const invalidRequest = (): BridgeResult<never> => problemResult(400, 'INVALID_REQUEST');

export function problemResult(status: number, code: string): BridgeResult<never> {
  return { ok: false, problem: { status, code, fieldErrors: [] } };
}

function toBridgeProblem(p: ApiProblem): BridgeProblem {
  return {
    status: p.status,
    code: p.code,
    ...(p.retryAfterSeconds !== undefined && { retryAfterSeconds: p.retryAfterSeconds }),
    fieldErrors: p.fieldErrors.map((f) => ({ field: f.field, message: f.message })),
    ...(p.requestId !== undefined && { requestId: p.requestId }),
    ...(p.conflicts.length > 0 && { conflicts: structuredClone(p.conflicts) }),
    ...(p.overlapConfirmation !== undefined && { overlapConfirmation: p.overlapConfirmation }),
    ...(p.currentVersion !== undefined && { currentVersion: p.currentVersion }),
    ...(p.assignedConsultant !== undefined && {
      assignedConsultant: { staff_id: p.assignedConsultant.staff_id, display_name: p.assignedConsultant.display_name },
    }),
    ...(p.attemptsLeft !== undefined && { attemptsLeft: p.attemptsLeft }),
  };
}

/**
 * Runs an API call and folds every outcome into a BridgeResult that survives structured clone. Nothing thrown
 * is passed on: an Error's message or stack could carry request details, so unknown errors become a bare 500.
 */
export async function toBridgeResult<T>(fn: () => Promise<T>): Promise<BridgeResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof ApiProblem) return { ok: false, problem: toBridgeProblem(error) };
    if (error instanceof ApiNetworkError) return { ok: false, network: true };
    return problemResult(500, 'INTERNAL_ERROR');
  }
}

type AnyMethod = (...args: never[]) => Promise<unknown>;
export type ApiClientLike = Record<string, AnyMethod | undefined>;

export interface ApiBridge {
  /** `method` and `args` come from the renderer and are untrusted. */
  call(method: unknown, args: unknown): Promise<BridgeResult<unknown>>;
}

export type SessionTokenPair = { access_token: string; refresh_token: string };

export interface ApiBridgeHooks {
  /**
   * Makes the signed-in session the one a phone verification just bound its proof to: the new tokens when the
   * answer carries them, a refresh of the current session on an idempotent replay. False when that failed.
   */
  adoptSession(tokens: SessionTokenPair | undefined): Promise<boolean>;
}

/**
 * The phone step's answer carries fresh session tokens. They stay in main: the session adopts them and the
 * renderer gets the answer without them. A failed adoption is retryable (the same idempotency key replays).
 */
async function afterPhoneVerify(result: BridgeResult<unknown>, hooks: ApiBridgeHooks | undefined): Promise<BridgeResult<unknown>> {
  if (!result.ok) return result;
  const { session, ...rest } = (result.data ?? {}) as { session?: SessionTokenPair } & Record<string, unknown>;
  const tokens = session ? { access_token: session.access_token, refresh_token: session.refresh_token } : undefined;
  const adopted = hooks ? await hooks.adoptSession(tokens).catch(() => false) : false;
  if (!adopted) return problemResult(503, 'TEMPORARILY_UNAVAILABLE');
  return { ok: true, data: rest };
}

/** The renderer's door to the API: an allowlist of method names, called on the signed-in session's client. */
export function createApiBridge(getClient: () => ApiClientLike | null, hooks?: ApiBridgeHooks): ApiBridge {
  return {
    async call(method, args) {
      if (typeof method !== 'string' || !ALLOWED.has(method) || !Array.isArray(args)) return invalidRequest();
      const client = getClient();
      if (!client) return problemResult(401, 'UNAUTHENTICATED');
      const fn = client[method];
      if (typeof fn !== 'function') return invalidRequest();
      const result = await toBridgeResult(() => (fn as (...a: unknown[]) => Promise<unknown>).apply(client, args));
      return method === 'verifyPhoneChallenge' ? afterPhoneVerify(result, hooks) : result;
    },
  };
}
