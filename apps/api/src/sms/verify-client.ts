import { DomainError, type ErrorCode } from '@omni/booking-domain';
import { RetryableError } from '../http/problem.js';

export type SmsLocale = 'he' | 'en';

/**
 * The SMS verification port (D197). The provider generates, sends and checks every code; the API never sees,
 * generates, stores or logs one beyond passing the caller's attempt through to `check`.
 */
export interface SmsVerifyClient {
  /** Sends a code to the number. Throws RATE_LIMITED (RetryableError) or SMS_UNAVAILABLE. */
  start(phoneE164: string, locale: SmsLocale): Promise<{ providerChallengeId: string }>;
  /**
   * Resolves only when the provider approves `code` for the number. Throws CHALLENGE_INVALID, CHALLENGE_EXPIRED
   * (no pending verification for the number, or the provider's check cap was reached), RATE_LIMITED
   * (RetryableError) or SMS_UNAVAILABLE.
   */
  check(phoneE164: string, code: string): Promise<void>;
}

export interface TwilioOptions {
  accountSid: string;
  authToken: string;
  serviceSid: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const START_RETRY_AFTER_SECONDS = 600;
const CHECK_RETRY_AFTER_SECONDS = 60;

// Twilio Verify error codes we act on (verified against Twilio's error reference, 2026-10-23). Everything else is
// the provider being unavailable; the provider's text is never copied into our errors or logs.
const NOT_FOUND = 20404; // Not Found: no pending verification for the number
const MAX_CHECK_ATTEMPTS = 60202; // Max (5) verification check attempts reached (HTTP 429)
const MAX_SEND_ATTEMPTS = 60203; // Max send attempts reached (HTTP 429)

function unavailable(): DomainError {
  return new DomainError('SMS_UNAVAILABLE', 'The SMS provider is unavailable');
}

function retryAfterOf(res: Response, fallback: number): number {
  const raw = Number(res.headers.get('retry-after'));
  return Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : fallback;
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export class TwilioVerifyClient implements SmsVerifyClient {
  private readonly base: string;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: TwilioOptions) {
    this.base = `https://verify.twilio.com/v2/Services/${encodeURIComponent(opts.serviceSid)}`;
    this.auth = `Basic ${Buffer.from(`${opts.accountSid}:${opts.authToken}`).toString('base64')}`;
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async post(path: string, form: Record<string, string>): Promise<{ res: Response; body: Record<string, unknown> }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method: 'POST',
        headers: { authorization: this.auth, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw unavailable();
    }
    return { res, body: await bodyOf(res) };
  }

  async start(phoneE164: string, locale: SmsLocale): Promise<{ providerChallengeId: string }> {
    const { res, body } = await this.post('/Verifications', { To: phoneE164, Channel: 'sms', Locale: locale });
    if (res.ok) {
      if (typeof body['sid'] !== 'string') throw unavailable();
      return { providerChallengeId: body['sid'] };
    }
    if (res.status === 429 || body['code'] === MAX_SEND_ATTEMPTS) {
      throw new RetryableError('RATE_LIMITED', retryAfterOf(res, START_RETRY_AFTER_SECONDS), 'Too many SMS requests');
    }
    throw unavailable();
  }

  async check(phoneE164: string, code: string): Promise<void> {
    const { res, body } = await this.post('/VerificationCheck', { To: phoneE164, Code: code });
    if (res.ok) {
      if (body['status'] === 'approved') return;
      if (typeof body['status'] === 'string') throw new DomainError('CHALLENGE_INVALID');
      throw unavailable();
    }
    // The error code outranks the HTTP status: 60202 arrives as a 429 but means the verification is spent.
    if (res.status === 404 || body['code'] === NOT_FOUND || body['code'] === MAX_CHECK_ATTEMPTS) {
      throw new DomainError('CHALLENGE_EXPIRED');
    }
    if (res.status === 429) {
      throw new RetryableError('RATE_LIMITED', retryAfterOf(res, CHECK_RETRY_AFTER_SECONDS), 'Too many SMS requests');
    }
    throw unavailable();
  }
}

export interface FakeCall {
  method: 'start' | 'check';
  args: unknown[];
}

/**
 * Test double that behaves like Twilio Verify: the code is always 123456, a check needs a pending start for the
 * number, an approved check consumes it, and failNext fails the next call once (leaving state untouched).
 */
export class FakeVerifyClient implements SmsVerifyClient {
  static readonly CODE = '123456' as const;
  readonly calls: FakeCall[] = [];
  private readonly pending = new Set<string>();
  private failure: { code: ErrorCode; retryAfterSeconds?: number } | undefined;
  private seq = 0;

  /** Forgets calls, pending verifications and any failure still queued: for a fake shared between tests. */
  reset(): void {
    this.calls.length = 0;
    this.pending.clear();
    this.failure = undefined;
  }

  failNext(code: ErrorCode, retryAfterSeconds?: number): void {
    this.failure = retryAfterSeconds === undefined ? { code } : { code, retryAfterSeconds };
  }

  private enter(method: FakeCall['method'], args: unknown[]): void {
    this.calls.push({ method, args });
    const f = this.failure;
    if (f) {
      this.failure = undefined;
      throw f.retryAfterSeconds === undefined
        ? new DomainError(f.code)
        : new RetryableError(f.code, f.retryAfterSeconds);
    }
  }

  async start(phoneE164: string, locale: SmsLocale): Promise<{ providerChallengeId: string }> {
    this.enter('start', [phoneE164, locale]);
    this.pending.add(phoneE164);
    this.seq += 1;
    return { providerChallengeId: `fake-verification-${this.seq}` };
  }

  async check(phoneE164: string, code: string): Promise<void> {
    this.enter('check', [phoneE164, code]);
    if (!this.pending.has(phoneE164)) throw new DomainError('CHALLENGE_EXPIRED');
    if (code !== FakeVerifyClient.CODE) throw new DomainError('CHALLENGE_INVALID');
    this.pending.delete(phoneE164);
  }
}

/**
 * Local development: sends nothing, approves 123456 for a number that had a start (and, unlike Twilio, keeps it
 * pending so the code can be reused while developing). Refused on any Vercel deployment by the environment schema.
 * Logs nothing, so no phone number or code reaches a log.
 */
export class DevVerifyClient implements SmsVerifyClient {
  static readonly CODE = '123456' as const;
  private readonly pending = new Set<string>();
  private seq = 0;

  async start(phoneE164: string, _locale: SmsLocale): Promise<{ providerChallengeId: string }> {
    this.pending.add(phoneE164);
    this.seq += 1;
    return { providerChallengeId: `dev-verification-${this.seq}` };
  }

  async check(phoneE164: string, code: string): Promise<void> {
    if (!this.pending.has(phoneE164)) throw new DomainError('CHALLENGE_EXPIRED');
    if (code !== DevVerifyClient.CODE) throw new DomainError('CHALLENGE_INVALID');
  }
}

/** Fails closed: used when no SMS provider is configured. */
export class DisabledVerifyClient implements SmsVerifyClient {
  async start(_phoneE164: string, _locale: SmsLocale): Promise<{ providerChallengeId: string }> {
    throw unavailable();
  }
  async check(_phoneE164: string, _code: string): Promise<void> {
    throw unavailable();
  }
}
