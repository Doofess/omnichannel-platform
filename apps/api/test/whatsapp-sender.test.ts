import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { WhatsAppCodeSender } from '../src/verification/whatsapp-sender.js';
import { parseEnv } from '../src/env.js';

const PHONE = '+972501234567';
const CODE = '042137';

function sender(fetchFn: typeof fetch, timeoutMs = 2000): WhatsAppCodeSender {
  return new WhatsAppCodeSender({
    accessToken: 'TOKEN-SECRET',
    phoneNumberId: 'PNID',
    templateName: 'verify_code',
    graphVersion: 'v26.0',
    fetch: fetchFn,
    timeoutMs,
  });
}

afterEach(() => vi.restoreAllMocks());

describe('WhatsAppCodeSender', () => {
  it('posts the authentication template with the code in the body and the button', async () => {
    const fetchFn = vi.fn(async () => new Response('{"messages":[{"id":"wamid.X"}]}', { status: 200 }));
    await sender(fetchFn as unknown as typeof fetch).send(PHONE, CODE, 'en');

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v26.0/PNID/messages');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer TOKEN-SECRET');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '972501234567',
      type: 'template',
      template: {
        name: 'verify_code',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: CODE }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: CODE }] },
        ],
      },
    });
  });

  it('uses the Hebrew template language for locale he', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }));
    await sender(fetchFn as unknown as typeof fetch).send(PHONE, CODE, 'he');
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).template.language.code).toBe('he');
  });

  it('throws CODE_UNAVAILABLE on a Meta error and logs only the status and Meta code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 131026, message: `cannot reach ${PHONE} with ${CODE}` } }), {
          status: 400,
        }),
    );
    await expect(sender(fetchFn as unknown as typeof fetch).send(PHONE, CODE, 'en')).rejects.toMatchObject({
      name: 'DomainError',
      code: 'CODE_UNAVAILABLE',
    });
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toEqual({ level: 'error', event: 'whatsapp_send_failed', status: 400, meta_code: 131026 });
    for (const secret of [CODE, '972501234567', '501234567', 'TOKEN-SECRET']) expect(line).not.toContain(secret);
  });

  it('logs meta_code null when the error body is not Meta JSON', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 }));
    await expect(sender(fetchFn as unknown as typeof fetch).send(PHONE, CODE, 'en')).rejects.toBeInstanceOf(DomainError);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'error',
      event: 'whatsapp_send_failed',
      status: 502,
      meta_code: null,
    });
  });

  it('throws CODE_UNAVAILABLE on a network error and logs status null', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = vi.fn(async () => {
      throw new TypeError(`fetch failed for ${PHONE}`);
    });
    await expect(sender(fetchFn as unknown as typeof fetch).send(PHONE, CODE, 'en')).rejects.toMatchObject({
      code: 'CODE_UNAVAILABLE',
    });
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toEqual({ level: 'error', event: 'whatsapp_send_failed', status: null, meta_code: null });
    expect(line).not.toContain('972');
  });

  it('gives up after timeoutMs when Meta never answers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const started = Date.now();
    await expect(sender(fetchFn as unknown as typeof fetch, 100).send(PHONE, CODE, 'en')).rejects.toMatchObject({
      code: 'CODE_UNAVAILABLE',
    });
    expect(Date.now() - started).toBeLessThan(150);
  });
});

describe('VERIFY_MODE=whatsapp environment', () => {
  const BASE = {
    API_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SECRET_KEY: 'placeholder-not-a-secret',
    REQUEST_DIGEST_KEY: 'k'.repeat(32),
    PUSH_TOKEN_KEY: randomBytes(32).toString('base64'),
    VERIFY_MODE: 'whatsapp',
    STORAGE_MODE: 'memory',
    VERIFY_CODE_KEY: randomBytes(32).toString('base64'),
  };
  const WA = { WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TEMPLATE_NAME: 'verify_code' };

  it('parses with the three keys and defaults the Graph version to v26.0', () => {
    const env = parseEnv({ ...BASE, ...WA });
    expect(env.WHATSAPP_GRAPH_VERSION).toBe('v26.0');
    expect(env.WHATSAPP_TEMPLATE_NAME).toBe('verify_code');
  });

  it('accepts an explicit Graph version', () => {
    expect(parseEnv({ ...BASE, ...WA, WHATSAPP_GRAPH_VERSION: 'v27.0' }).WHATSAPP_GRAPH_VERSION).toBe('v27.0');
  });

  it.each(['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE_NAME'] as const)(
    'rejects a missing or empty %s',
    (name) => {
      const { [name]: _omit, ...rest } = WA;
      expect(() => parseEnv({ ...BASE, ...rest })).toThrow(new RegExp(name));
      expect(() => parseEnv({ ...BASE, ...rest, [name]: '' })).toThrow(new RegExp(name));
    },
  );

  it('does not require the WhatsApp keys in other modes', () => {
    expect(() => parseEnv({ ...BASE, VERIFY_MODE: 'disabled' })).not.toThrow();
  });
});
