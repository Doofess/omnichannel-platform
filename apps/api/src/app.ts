import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { Db } from './db/client.js';
import type { Env } from './env.js';
import { clientVersionMiddleware } from './http/client-version.js';
import { toProblem } from './http/problem.js';
import { authAndActorMiddleware } from './auth/actor.js';
import { operationsRoutes } from './ops/routes.js';
import { admissionRoutes } from './routes/admission.js';
import { cardRoutes } from './routes/cards.js';
import { colourRoutes } from './routes/colours.js';
import { localityRoutes } from './routes/localities.js';
import { observanceRoutes } from './routes/observances.js';
import { branchInfoRoutes } from './routes/branch-info.js';
import { bookingContactRoutes } from './routes/booking-contact.js';
import { bookingReadRoutes } from './routes/booking-read.js';
import { bookingWriteRoutes } from './routes/booking-write.js';
import { deskSignInRoutes } from './routes/desk-sign-in.js';
import { deskStaffRoutes } from './routes/desk-verification.js';
import { desktopAuthRoutes } from './routes/desktop-auth.js';
import { deviceRoutes } from './routes/devices.js';
import { activityRoutes } from './routes/activity.js';
import { inboxRoutes } from './routes/inbox.js';
import { importRoutes } from './routes/imports.js';
import { coupleRoutes } from './routes/couples.js';
import { creditRequestRoutes } from './routes/credit-requests.js';
import { mediaRoutes } from './routes/media.js';
import { memberRoutes } from './routes/members.js';
import { priceListRoutes } from './routes/price-list.js';
import { reportRoutes } from './routes/reports.js';
import { recoveryRoutes } from './routes/recoveries.js';
import { staffAdminRoutes } from './routes/staff-admin.js';
import { accountRoutes, configurationRoutes } from './routes/me.js';
import { passkeyRoutes, type PasskeyProvider } from './routes/passkey.js';
import { providerAvailabilityRoutes } from './routes/provider-availability.js';
import { signInRoutes } from './routes/sign-in.js';
import { standingSeriesRoutes } from './routes/standing-series.js';
import { searchRoutes } from './routes/search.js';
import { tourRoutes } from './routes/tours.js';
import type { ActorContext } from './db/client.js';
import type { JwtVerifier } from './auth/jwt.js';
import type { SessionMinter } from './auth/session-minter.js';
import type { SessionInfo } from './auth/session.js';
import type { ObjectStore } from './media/store.js';
import { timingMiddleware } from './obs/timing.js';
import type { CodeSender } from './verification/code-sender.js';
import type { PublicLimit, PublicLimitName } from './verification/public-limits.js';

export type { JwtVerifier } from './auth/jwt.js';

export type { CodeSender } from './verification/code-sender.js';

export interface AppDeps {
  env: Env;
  db: Db;
  verifyJwt: JwtVerifier;
  /** Delivers phone codes (D200). */
  codeSender: CodeSender;
  /** HMAC key for code digests (VERIFY_CODE_KEY). */
  codeKey: Buffer;
  /** Makes a code; tests and `dev` fix it, `whatsapp` uses newCode. */
  newCode: () => string;
  /** Private object storage for profile and branch-page files. */
  store: ObjectStore;
  now?: () => Date;
  /** Overrides ISSUE_RESPONSE_FLOOR_MS (tests use 0). */
  codeIssueFloorMs?: number;
  /** Overrides ISSUE_SEND_DEADLINE_MS. */
  codeSendDeadlineMs?: number;
  /** Mints a Supabase session for desktop quick sign-in (plan 23); without one that route answers TEMPORARILY_UNAVAILABLE. */
  sessionMinter?: SessionMinter;
  /** Replaces entries of PUBLIC_LIMITS (tests give each app its own buckets and small maximums). */
  publicLimits?: Partial<Record<PublicLimitName, PublicLimit>>;
  /** The passkey boundary; without one every passkey route answers AUTH_METHOD_UNAVAILABLE. */
  passkey?: PasskeyProvider;
}

export type AppEnv = { Variables: { requestId: string; session: SessionInfo; actor: ActorContext; deps: AppDeps } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The public surface: GET /auth/configuration reads no token and returns only what a sign-in screen needs; the three desktop
 * quick sign-in routes take a device token in the body instead of a session; the branch page
 * (plan 16, D208) is the list of branches and one branch by id. A `:name` segment matches exactly one non-empty path
 * segment (the handler checks it is a uuid); nothing else under /public/ is open.
 */
export const PUBLIC_ROUTES: readonly { method: string; path: string }[] = [
  { method: 'GET', path: '/api/v1/auth/configuration' },
  { method: 'GET', path: '/api/v1/public/branches' },
  { method: 'GET', path: '/api/v1/public/branches/:branch_id' },
  // Desktop quick sign-in (plan 23): the remembered-device token in the body is the credential, not a session.
  { method: 'POST', path: '/api/v1/auth/desktop/quick-challenges' },
  { method: 'POST', path: '/api/v1/auth/desktop/quick-sessions' },
  { method: 'POST', path: '/api/v1/auth/desktop/devices/revoke' },
  // Phone sign-in (no account yet): the limits per address, per phone and global stand in for the session.
  { method: 'POST', path: '/api/v1/auth/sign-in/codes' },
  { method: 'POST', path: '/api/v1/auth/sign-in/codes/:id/verify' },
  // Desk sign-in: the pickup token in the body is the person's secret, as the device token is for desktop quick sign-in.
  { method: 'POST', path: '/api/v1/auth/desk-sign-in' },
  { method: 'POST', path: '/api/v1/auth/desk-sign-in/status' },
  { method: 'POST', path: '/api/v1/auth/desk-sign-in/withdraw' },
  // Windows PIN sign-in: the device token and the PIN in the body are the credential.
  { method: 'POST', path: '/api/v1/auth/desktop/pin-sessions' },
];

function matchesPattern(pattern: string, path: string): boolean {
  const want = pattern.split('/');
  const got = path.split('/');
  return want.length === got.length && want.every((w, i) => (w.startsWith(':') ? got[i] !== '' : w === got[i]));
}

function isPublicRoute(method: string, path: string): boolean {
  return PUBLIC_ROUTES.some((r) => r.method === method && matchesPattern(r.path, path));
}

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', timingMiddleware(deps.env.API_TIMING === '1'));

  app.use('*', async (c, next) => {
    const inbound = c.req.header('x-request-id');
    const requestId = inbound !== undefined && UUID.test(inbound) ? inbound : crypto.randomUUID();
    c.set('requestId', requestId);
    c.set('deps', deps);
    c.header('x-request-id', requestId);
    c.header('Cache-Control', 'private, no-store');
    await next();
  });

  // Before the guard: an out-of-date Windows app is told to update even on a public route or without a session.
  app.use('/api/v1/*', clientVersionMiddleware(deps.env.DESKTOP_MIN_VERSION));

  // One guard in front of everything under /api/v1: a route mounted later is authenticated by default.
  // The only way out is the explicit allowlist below; adding to it is a deliberate act.
  const authenticate = authAndActorMiddleware(deps);
  app.use('/api/v1/*', async (c, next) => {
    if (isPublicRoute(c.req.method, c.req.path)) {
      await next();
      return;
    }
    await authenticate(c, next);
  });
  app.route('/api/v1/operations', operationsRoutes(deps));
  app.route('/api/v1/auth/desktop', desktopAuthRoutes(deps));
  app.route('/api/v1/auth/sign-in', signInRoutes(deps));
  app.route('/api/v1/auth/desk-sign-in', deskSignInRoutes(deps));
  app.route('/api/v1/me/admission-checks', admissionRoutes(deps));
  app.route('/api/v1', configurationRoutes());
  app.route('/api/v1', accountRoutes(deps));
  app.route('/api/v1', passkeyRoutes(deps));
  app.route('/api/v1', deviceRoutes(deps));
  app.route('/api/v1', inboxRoutes(deps));
  app.route('/api/v1', activityRoutes(deps));
  app.route('/api/v1', importRoutes(deps));
  app.route('/api/v1', deskStaffRoutes(deps));
  // before the read routes: /appointments/outside-branch-hours must not be taken for /appointments/:id
  app.route('/api/v1', bookingContactRoutes(deps));
  app.route('/api/v1', bookingReadRoutes(deps));
  app.route('/api/v1', bookingWriteRoutes(deps));
  app.route('/api/v1', tourRoutes(deps));
  app.route('/api/v1', searchRoutes(deps));
  app.route('/api/v1', providerAvailabilityRoutes(deps));
  app.route('/api/v1', standingSeriesRoutes(deps));
  app.route('/api/v1', memberRoutes(deps));
  app.route('/api/v1', staffAdminRoutes(deps));
  app.route('/api/v1', recoveryRoutes(deps));
  app.route('/api/v1', priceListRoutes(deps));
  app.route('/api/v1', reportRoutes(deps));
  app.route('/api/v1', coupleRoutes(deps));
  app.route('/api/v1', creditRequestRoutes(deps));
  app.route('/api/v1', mediaRoutes(deps));
  app.route('/api/v1', cardRoutes(deps));
  app.route('/api/v1', branchInfoRoutes(deps));
  app.route('/api/v1', colourRoutes(deps));
  app.route('/api/v1', observanceRoutes(deps));
  app.route('/api/v1', localityRoutes(deps));
  // Later tasks mount the remaining sub-apps under /api/v1.

  app.onError((err, c) => toProblem(err, c.get('requestId')));
  app.notFound((c) => toProblem(new DomainError('NOT_FOUND'), c.get('requestId')));

  return app;
}
