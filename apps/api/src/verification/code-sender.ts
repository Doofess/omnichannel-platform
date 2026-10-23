import { DomainError, type ErrorCode } from '@omni/booking-domain';

export type CodeLocale = 'he' | 'en';

/**
 * Delivers a one-time code to a phone (D200). The API generates and checks the code; the sender only delivers it.
 * Throws CODE_UNAVAILABLE (or RATE_LIMITED) when it cannot; the issue route logs that and never answers it (D181).
 */
export interface CodeSender {
  send(phoneE164: string, code: string, locale: CodeLocale): Promise<void>;
}

/** Test double: records what was sent and can be told to fail the next send once. */
export class FakeCodeSender implements CodeSender {
  readonly sent: { phoneE164: string; code: string; locale: CodeLocale }[] = [];
  private failing: ErrorCode | undefined;

  /** Forgets what was sent and any failure still queued: for a fake shared between tests. */
  reset(): void {
    this.sent.length = 0;
    this.failing = undefined;
  }

  /** Fails the next send once with this code (default CODE_UNAVAILABLE). */
  failNext(code: ErrorCode = 'CODE_UNAVAILABLE'): void {
    this.failing = code;
  }

  async send(phoneE164: string, code: string, locale: CodeLocale): Promise<void> {
    if (this.failing !== undefined) {
      const code = this.failing;
      this.failing = undefined;
      throw new DomainError(code);
    }
    this.sent.push({ phoneE164, code, locale });
  }
}

/** Local development: sends nothing (the dev code generator is fixed). Refused on Vercel by the environment schema. */
export class DevCodeSender implements CodeSender {
  async send(_phoneE164: string, _code: string, _locale: CodeLocale): Promise<void> {}
}

/** Fails closed: used when no channel is configured. */
export class DisabledCodeSender implements CodeSender {
  async send(_phoneE164: string, _code: string, _locale: CodeLocale): Promise<void> {
    throw new DomainError('CODE_UNAVAILABLE', 'No code channel is configured');
  }
}
