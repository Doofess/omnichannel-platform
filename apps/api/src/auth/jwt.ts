import { DomainError } from '@omni/booking-domain';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';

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

/**
 * Verifies a Supabase access token against the project JWKS. Any failure (bad signature, algorithm,
 * issuer, audience, expiry, missing or malformed claims) is `UNAUTHENTICATED`. Detail stays out of the
 * response.
 */
export function createJwtVerifier(opts: {
  issuer: string;
  audience: 'authenticated';
  jwks: JWTVerifyGetKey;
}): JwtVerifier {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, opts.jwks, {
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
    } catch {
      throw new DomainError('UNAUTHENTICATED');
    }
  };
}
