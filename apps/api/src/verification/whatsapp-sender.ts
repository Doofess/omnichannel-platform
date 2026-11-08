import { DomainError } from '@omni/booking-domain';
import type { CodeLocale, CodeSender } from './code-sender.js';

/** Strips the leading plus: the WhatsApp Cloud API takes numbers that way. */
const bare = (phone: string): string => phone.replace(/^\+/, '');

export interface WhatsAppSenderOptions {
  accessToken: string;
  phoneNumberId: string;
  /** The approved authentication template; one name, approved in both `he` and `en`. */
  templateName: string;
  /** Graph API version, for example `v27.0`. */
  graphVersion: string;
  fetch?: typeof fetch;
  /** The whole send, response body included, is abandoned after this. */
  timeoutMs: number;
}

/** Meta's error code from an error body, or null. Nothing else of the body is read. */
function metaCode(body: unknown): number | null {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'number' && Number.isInteger(code) ? code : null;
}

/**
 * Delivers the code as a WhatsApp authentication template through the Meta Cloud API (D200). Codes only. The code is the
 * template's body parameter and, for the copy-code button, its url-button parameter (at most 15 characters).
 * A failure throws CODE_UNAVAILABLE after logging the HTTP status and Meta's numeric error code, never the code, the
 * phone, the token or the response body.
 */
export class WhatsAppCodeSender implements CodeSender {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly opts: WhatsAppSenderOptions) {
    this.fetchFn = opts.fetch ?? fetch;
  }

  async send(phoneE164: string, code: string, locale: CodeLocale): Promise<void> {
    const { accessToken, phoneNumberId, templateName, graphVersion, timeoutMs } = this.opts;
    const signal = AbortSignal.timeout(timeoutMs);
    // Aborts the request and also ends the wait if the fetch ignores the signal.
    const timedOut = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    timedOut.catch(() => {});

    let status: number | null = null;
    let meta: number | null = null;
    let ok = false;
    try {
      await Promise.race([
        (async () => {
          const res = await this.fetchFn(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: bare(phoneE164),
              type: 'template',
              template: {
                name: templateName,
                language: { code: locale },
                components: [
                  { type: 'body', parameters: [{ type: 'text', text: code }] },
                  { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
                ],
              },
            }),
            signal,
          });
          status = res.status;
          ok = res.ok;
          if (!ok) meta = metaCode(await res.json().catch(() => null));
        })(),
        timedOut,
      ]);
    } catch {
      ok = false;
    }
    if (!ok) {
      console.error(JSON.stringify({ level: 'error', event: 'whatsapp_send_failed', status, meta_code: meta }));
      throw new DomainError('CODE_UNAVAILABLE');
    }
  }
}
