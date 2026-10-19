import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { Db } from './db/client.js';
import type { Env } from './env.js';
import { toProblem } from './http/problem.js';
import { actingRoleMiddleware, authMiddleware } from './auth/actor.js';
import { operationsRoutes } from './ops/routes.js';
import { admissionRoutes } from './routes/admission.js';
import { phoneChallengeRoutes } from './routes/phone.js';
import { staffChallengeRoutes } from './routes/staff.js';
import type { ActorContext } from './db/client.js';
import type { JwtVerifier } from './auth/jwt.js';
import type { SessionInfo } from './auth/session.js';
import type { SupabaseVerifyClient } from './sms/verify-client.js';

export type { JwtVerifier } from './auth/jwt.js';

export type { SupabaseVerifyClient } from './sms/verify-client.js';

export interface AppDeps {
  env: Env;
  db: Db;
  verifyJwt: JwtVerifier;
  verify: SupabaseVerifyClient;
  now?: () => Date;
}

export type AppEnv = { Variables: { requestId: string; session: SessionInfo; actor: ActorContext; deps: AppDeps } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const inbound = c.req.header('x-request-id');
    const requestId = inbound !== undefined && UUID.test(inbound) ? inbound : crypto.randomUUID();
    c.set('requestId', requestId);
    c.set('deps', deps);
    c.header('x-request-id', requestId);
    c.header('Cache-Control', 'private, no-store');
    await next();
  });

  app.use('/api/v1/operations/*', authMiddleware(deps), actingRoleMiddleware(deps));
  app.route('/api/v1/operations', operationsRoutes(deps));
  for (const base of ['/api/v1/auth/phone-challenges', '/api/v1/auth/staff-challenges']) {
    app.use(base, authMiddleware(deps), actingRoleMiddleware(deps));
    app.use(`${base}/*`, authMiddleware(deps), actingRoleMiddleware(deps));
  }
  app.route('/api/v1/auth/phone-challenges', phoneChallengeRoutes(deps));
  app.route('/api/v1/auth/staff-challenges', staffChallengeRoutes(deps));
  app.use('/api/v1/me/admission-checks', authMiddleware(deps), actingRoleMiddleware(deps));
  app.route('/api/v1/me/admission-checks', admissionRoutes(deps));
  // Later tasks mount the remaining sub-apps under /api/v1.

  app.onError((err, c) => toProblem(err, c.get('requestId')));
  app.notFound((c) => toProblem(new DomainError('NOT_FOUND'), c.get('requestId')));

  return app;
}
