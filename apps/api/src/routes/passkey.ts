import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import type { ActorContext } from '../db/client.js';
import { idParam, optionalJsonObject } from '../http/body.js';
import { runIdempotent } from '../ops/idempotency.js';

export interface PasskeyInput {
  actor: ActorContext;
  /** The enrollment or sign-in challenge id from the path (verify routes only). */
  id?: string;
  body: Record<string, unknown>;
}
export type PasskeyCall = (input: PasskeyInput) => Promise<{ status: number; data: unknown }>;

/** The passkey boundary. A real provider replaces the default when passkeys ship. */
export interface PasskeyProvider {
  beginEnrollment: PasskeyCall;
  finishEnrollment: PasskeyCall;
  beginSignin: PasskeyCall;
  finishSignin: PasskeyCall;
}

const unavailable: PasskeyCall = () => Promise.reject(new DomainError('AUTH_METHOD_UNAVAILABLE'));

/** No passkey support yet: every call is AUTH_METHOD_UNAVAILABLE. */
export const unavailablePasskeys: PasskeyProvider = {
  beginEnrollment: unavailable,
  finishEnrollment: unavailable,
  beginSignin: unavailable,
  finishSignin: unavailable,
};

/**
 * The four passkey routes (section 5.2), mounted at /api/v1 behind the auth and acting-role middleware. Each goes
 * token, then idempotency, then the provider, so the stub answers 422 AUTH_METHOD_UNAVAILABLE only to a valid,
 * keyed request, and a replay under the same key returns the same answer without calling the provider again.
 */
export function passkeyRoutes(deps: Pick<AppDeps, 'passkey'>): Hono<AppEnv> {
  const provider = deps.passkey ?? unavailablePasskeys;
  const routes = new Hono<AppEnv>();

  const route = (path: string, kind: string, pick: (p: PasskeyProvider) => PasskeyCall, withId: boolean): void => {
    routes.post(path, async (c) => {
      const id = withId ? idParam(c) : undefined;
      const body = await optionalJsonObject(c);
      const call = pick(provider);
      return runIdempotent(c, id === undefined ? kind : `${kind}:${id}`, body, () =>
        call({ actor: c.get('actor'), ...(id === undefined ? {} : { id }), body }),
      );
    });
  };

  route('/me/passkey-enrollments', 'passkey.enroll.begin', (p) => p.beginEnrollment, false);
  route('/me/passkey-enrollments/:id/verify', 'passkey.enroll.finish', (p) => p.finishEnrollment, true);
  route('/auth/passkey-signin-challenges', 'passkey.signin.begin', (p) => p.beginSignin, false);
  route('/auth/passkey-signin-challenges/:id/verify', 'passkey.signin.finish', (p) => p.finishSignin, true);

  return routes;
}
