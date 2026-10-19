import { DomainError } from '@omni/booking-domain';
import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { RetryableError } from '../http/problem.js';

/** The Supabase Auth access-token claims the API reads. */
export interface SupabaseClaims {
  sub: string;
  session_id: string;
  iss: string;
  aud: string | string[];
  role: string;
  exp: number;
  iat: number;
  aal?: string;
  is_anonymous?: boolean;
}

export interface VerifiedToken {
  sub: string;
  sessionId: string;
  aal: string;
  iat: number;
  exp: number;
}

export type JwtVerifier = (token: string) => Promise<VerifiedToken>;

// Asymmetric only: never HS* (a shared secret) and never "none". jose also refuses "none".
const ALGORITHMS = ['ES256', 'RS256'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Seconds a client waits before retrying after the key set could not be fetched.
const JWKS_RETRY_AFTER_SECONDS = 5;

/** The key set could not be fetched (timeout, network, non-2xx, unusable document): ours to retry, not a bad token. */
class JwksUnavailable extends Error {}
/** The key resolver failed in a way that is neither a fetch failure nor a verdict on the token: an API defect. */
class JwksResolverDefect extends Error {}

// jose raises a bare JOSEError (code ERR_JOSE_GENERIC) for a non-2xx key set answer, with this message.
const JWKS_NON_2XX = /^Expected 200 OK from the JSON Web Key Set HTTP response/;

type Verdict = 'unavailable' | 'token' | 'defect';

/**
 * Sorts what a key resolver threw. Fetch failures (jose timeout / invalid document / non-2xx, and transport
 * errors: a fetch TypeError, an abort or a timeout) are 503. The other jose errors are about the token (unknown
 * or ambiguous key id, unsupported key) and stay 401. Anything else is unexpected: 500, never a guess.
 */
function classifyResolverError(err: unknown): Verdict {
  if (err instanceof errors.JOSEError) {
    if (err.code === 'ERR_JWKS_TIMEOUT' || err.code === 'ERR_JWKS_INVALID') return 'unavailable';
    if (err.code === 'ERR_JOSE_GENERIC') return JWKS_NON_2XX.test(err.message) ? 'unavailable' : 'defect';
    return 'token';
  }
  if (err instanceof TypeError) return 'unavailable'; // what fetch throws for a transport failure
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) return 'unavailable';
  return 'defect';
}

/**
 * Verifies a Supabase access token against the project JWKS. A bad signature, algorithm, issuer,
 * audience, expiry, unknown key id, or missing or malformed claims is `UNAUTHENTICATED`; detail stays out
 * of the response. A JWKS that cannot be fetched is `TEMPORARILY_UNAVAILABLE` with `Retry-After`, because
 * the caller's token may be perfectly good.
 */
export function createJwtVerifier(opts: {
  issuer: string;
  audience: 'authenticated';
  jwks: JWTVerifyGetKey;
}): JwtVerifier {
  const jwks: JWTVerifyGetKey = async (header, input) => {
    try {
      return await opts.jwks(header, input);
    } catch (err) {
      const verdict = classifyResolverError(err);
      if (verdict === 'unavailable') throw new JwksUnavailable();
      if (verdict === 'defect') {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'jwks_resolver_error',
            name: err instanceof Error ? err.name : typeof err,
          }),
        );
        throw new JwksResolverDefect();
      }
      throw err;
    }
  };
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: opts.issuer,
        audience: opts.audience,
        algorithms: ALGORITHMS,
        // jose only checks `exp` when present, so a token without one would never expire.
        requiredClaims: ['exp', 'iat', 'sub', 'session_id'],
      });
      const claims = payload as Record<string, unknown>;
      const { sub, session_id: sessionId, role, aal, iat, exp } = claims;
      if (
        typeof sub !== 'string' ||
        !UUID.test(sub) ||
        typeof sessionId !== 'string' ||
        !UUID.test(sessionId) ||
        role !== 'authenticated' ||
        claims['is_anonymous'] === true ||
        typeof iat !== 'number' ||
        typeof exp !== 'number'
      ) {
        throw new Error('claims rejected');
      }
      return { sub, sessionId, aal: typeof aal === 'string' ? aal : 'aal1', iat, exp };
    } catch (err) {
      if (err instanceof JwksUnavailable) {
        throw new RetryableError('TEMPORARILY_UNAVAILABLE', JWKS_RETRY_AFTER_SECONDS);
      }
      if (err instanceof JwksResolverDefect) throw new DomainError('INTERNAL_ERROR');
      throw new DomainError('UNAUTHENTICATED');
    }
  };
}
