import { DomainError, type ErrorCode } from '@omni/booking-domain';
import { RetryableError } from '../http/problem.js';

export interface SessionTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

/** The Supabase Auth (Twilio Verify) port. Supabase generates, sends and checks every code. */
export interface SupabaseVerifyClient {
  requestPhoneChange(userJwt: string, phoneE164: string): Promise<void>;
  verifyPhoneChange(userJwt: string, phoneE164: string, code: string): Promise<SessionTokens>;
  ensurePhoneFactor(userJwt: string, phoneE164: string): Promise<{ factorId: string }>;
  challengePhoneFactor(
    userJwt: string,
    factorId: string,
  ): Promise<{ providerChallengeId: string; expiresAt: string }>;
  verifyPhoneFactor(
    userJwt: string,
    factorId: string,
    providerChallengeId: string,
    code: string,
  ): Promise<SessionTokens>;
}

export interface GoTrueOptions {
  supabaseUrl: string;
  publishableKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;

// GoTrue error_code values we act on. Everything else is the provider being unavailable;
// the provider's text is never copied into our errors.
const EXPIRED = new Set(['otp_expired', 'mfa_challenge_expired', 'mfa_verification_rejected']);
const INVALID = new Set(['otp_invalid', 'mfa_verification_failed']);
const RATE = new Set(['over_sms_send_rate_limit', 'over_request_rate_limit']);

function unavailable(): DomainError {
  return new DomainError('SMS_UNAVAILABLE', 'The SMS provider is unavailable');
}

function retryAfterOf(res: Response): number {
  const raw = Number(res.headers.get('retry-after'));
  return Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : DEFAULT_RETRY_AFTER_SECONDS;
}

async function toError(res: Response): Promise<DomainError> {
  let bodyCode: unknown;
  try {
    bodyCode = ((await res.json()) as { error_code?: unknown } | null)?.error_code;
  } catch {
    bodyCode = undefined;
  }
  const code = typeof bodyCode === 'string' ? bodyCode : (res.headers.get('x-sb-error-code') ?? '');
  if (EXPIRED.has(code)) return new DomainError('CHALLENGE_EXPIRED');
  if (INVALID.has(code)) return new DomainError('CHALLENGE_INVALID');
  if (code === 'phone_exists') return new DomainError('PHONE_ALREADY_BOUND');
  if (RATE.has(code) || res.status === 429) {
    return new RetryableError('RATE_LIMITED', retryAfterOf(res), 'Too many SMS requests');
  }
  return unavailable();
}

function asTokens(body: unknown): SessionTokens {
  const b = (body ?? {}) as Partial<SessionTokens>;
  if (typeof b.access_token !== 'string' || typeof b.refresh_token !== 'string') throw unavailable();
  return {
    access_token: b.access_token,
    refresh_token: b.refresh_token,
    expires_in: typeof b.expires_in === 'number' ? b.expires_in : 3600,
  };
}

// auth.users and factor rows keep the number without the leading plus.
const bare = (phone: string): string => phone.replace(/^\+/, '');

export class GoTrueVerifyClient implements SupabaseVerifyClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly key: string;

  constructor(opts: GoTrueOptions) {
    this.base = opts.supabaseUrl.replace(/\/+$/, '');
    this.key = opts.publishableKey;
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async call(method: 'GET' | 'POST' | 'PUT', path: string, jwt: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/auth/v1${path}`, {
        method,
        headers: {
          apikey: this.key,
          authorization: `Bearer ${jwt}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw unavailable();
    }
    if (!res.ok) throw await toError(res);
    try {
      return await res.json();
    } catch {
      throw unavailable();
    }
  }

  async requestPhoneChange(userJwt: string, phoneE164: string): Promise<void> {
    await this.call('PUT', '/user', userJwt, { phone: phoneE164 });
  }

  async verifyPhoneChange(userJwt: string, phoneE164: string, code: string): Promise<SessionTokens> {
    return asTokens(
      await this.call('POST', '/verify', userJwt, { type: 'phone_change', phone: phoneE164, token: code }),
    );
  }

  async ensurePhoneFactor(userJwt: string, phoneE164: string): Promise<{ factorId: string }> {
    const user = (await this.call('GET', '/user', userJwt)) as {
      factors?: { id?: unknown; factor_type?: unknown; phone?: unknown }[];
    };
    const match = user.factors?.find(
      (f) => f.factor_type === 'phone' && typeof f.phone === 'string' && bare(f.phone) === bare(phoneE164),
    );
    if (match && typeof match.id === 'string') return { factorId: match.id };
    const made = (await this.call('POST', '/factors', userJwt, { factor_type: 'phone', phone: phoneE164 })) as {
      id?: unknown;
    };
    if (typeof made.id !== 'string') throw unavailable();
    return { factorId: made.id };
  }

  async challengePhoneFactor(
    userJwt: string,
    factorId: string,
  ): Promise<{ providerChallengeId: string; expiresAt: string }> {
    const out = (await this.call('POST', `/factors/${encodeURIComponent(factorId)}/challenge`, userJwt, {
      channel: 'sms',
    })) as { id?: unknown; expires_at?: unknown };
    if (typeof out.id !== 'string' || typeof out.expires_at !== 'number') throw unavailable();
    return { providerChallengeId: out.id, expiresAt: new Date(out.expires_at * 1000).toISOString() };
  }

  async verifyPhoneFactor(
    userJwt: string,
    factorId: string,
    providerChallengeId: string,
    code: string,
  ): Promise<SessionTokens> {
    return asTokens(
      await this.call('POST', `/factors/${encodeURIComponent(factorId)}/verify`, userJwt, {
        challenge_id: providerChallengeId,
        code,
      }),
    );
  }
}

export interface FakeCall {
  method: keyof SupabaseVerifyClient;
  args: unknown[];
}

/** Test double: the code is always 123456; records every call; failNext fails the next call once. */
export class FakeVerifyClient implements SupabaseVerifyClient {
  static readonly CODE = '123456';
  readonly calls: FakeCall[] = [];
  private failure: { code: ErrorCode; retryAfterSeconds?: number } | undefined;
  private seq = 0;

  failNext(code: ErrorCode, retryAfterSeconds?: number): void {
    this.failure = retryAfterSeconds === undefined ? { code } : { code, retryAfterSeconds };
  }

  private enter(method: keyof SupabaseVerifyClient, args: unknown[]): void {
    this.calls.push({ method, args });
    const f = this.failure;
    if (f) {
      this.failure = undefined;
      throw f.retryAfterSeconds === undefined
        ? new DomainError(f.code)
        : new RetryableError(f.code, f.retryAfterSeconds);
    }
  }

  private session(): SessionTokens {
    this.seq += 1;
    return { access_token: `fake-access-${this.seq}`, refresh_token: `fake-refresh-${this.seq}`, expires_in: 3600 };
  }

  private check(code: string): void {
    if (code !== FakeVerifyClient.CODE) throw new DomainError('CHALLENGE_INVALID');
  }

  async requestPhoneChange(userJwt: string, phoneE164: string): Promise<void> {
    this.enter('requestPhoneChange', [userJwt, phoneE164]);
  }

  async verifyPhoneChange(userJwt: string, phoneE164: string, code: string): Promise<SessionTokens> {
    this.enter('verifyPhoneChange', [userJwt, phoneE164, code]);
    this.check(code);
    return this.session();
  }

  async ensurePhoneFactor(userJwt: string, phoneE164: string): Promise<{ factorId: string }> {
    this.enter('ensurePhoneFactor', [userJwt, phoneE164]);
    return { factorId: `fake-factor-${phoneE164}` };
  }

  async challengePhoneFactor(
    userJwt: string,
    factorId: string,
  ): Promise<{ providerChallengeId: string; expiresAt: string }> {
    this.enter('challengePhoneFactor', [userJwt, factorId]);
    this.seq += 1;
    return {
      providerChallengeId: `fake-challenge-${this.seq}`,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    };
  }

  async verifyPhoneFactor(
    userJwt: string,
    factorId: string,
    providerChallengeId: string,
    code: string,
  ): Promise<SessionTokens> {
    this.enter('verifyPhoneFactor', [userJwt, factorId, providerChallengeId, code]);
    this.check(code);
    return this.session();
  }
}

/** Fails closed: used when no SMS provider is configured. */
export class DisabledVerifyClient implements SupabaseVerifyClient {
  private fail(): never {
    throw unavailable();
  }
  async requestPhoneChange(): Promise<void> {
    this.fail();
  }
  async verifyPhoneChange(): Promise<SessionTokens> {
    return this.fail();
  }
  async ensurePhoneFactor(): Promise<{ factorId: string }> {
    return this.fail();
  }
  async challengePhoneFactor(): Promise<{ providerChallengeId: string; expiresAt: string }> {
    return this.fail();
  }
  async verifyPhoneFactor(): Promise<SessionTokens> {
    return this.fail();
  }
}
