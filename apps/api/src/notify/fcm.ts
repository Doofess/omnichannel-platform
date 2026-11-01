// FCM HTTP v1 push transport (plan 26, Task 8). One request per message, data-only so the Android app builds the
// notification itself. The OAuth2 access token comes from a service-account JWT signed with node:crypto, cached until a
// minute before it expires. Nothing here logs, and no error code carries a token, a message body or a credential.

import { createSign } from 'node:crypto';
import { REQUEST_TIMEOUT_MS, type PushMessage, type PushReceipt, type PushTicket, type PushTransport } from './expo.js';

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const REFRESH_MARGIN_MS = 60_000;
const JWT_LIFETIME_S = 3600;

export type FcmServiceAccount = { client_email: string; private_key: string; token_uri?: string };
export type FcmOptions = {
  projectId: string;
  serviceAccount: FcmServiceAccount;
  timeoutMs?: number;
  now?: () => number;
};

const b64u = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

type FcmErrorBody = { error?: { status?: unknown; details?: unknown } };

function errorDetailCodes(body: FcmErrorBody): string[] {
  const details = body.error?.details;
  if (!Array.isArray(details)) return [];
  return details.flatMap((d) => (typeof d === 'object' && d !== null && typeof (d as { errorCode?: unknown }).errorCode === 'string' ? [(d as { errorCode: string }).errorCode] : []));
}

export class FcmPushTransport implements PushTransport {
  private cached: { token: string; expiresAt: number } | undefined;
  private inflight: Promise<string> | undefined;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly opts: FcmOptions,
  ) {
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.now = opts.now ?? Date.now;
  }

  private assertion(aud: string): string {
    const iat = Math.floor(this.now() / 1000);
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64u(
      JSON.stringify({ iss: this.opts.serviceAccount.client_email, scope: SCOPE, aud, iat, exp: iat + JWT_LIFETIME_S }),
    );
    const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(this.opts.serviceAccount.private_key);
    return `${head}.${claims}.${b64u(sig)}`;
  }

  private async exchange(): Promise<string> {
    const uri = this.opts.serviceAccount.token_uri ?? DEFAULT_TOKEN_URI;
    const res = await this.fetchFn(uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: this.assertion(uri) }).toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`fcm token request failed: HTTP ${res.status}`);
    const json = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof json.access_token !== 'string' || json.access_token === '') throw new Error('fcm token response has no access token');
    const lifetimeS = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : JWT_LIFETIME_S;
    this.cached = { token: json.access_token, expiresAt: this.now() + lifetimeS * 1000 };
    return json.access_token;
  }

  private accessToken(): Promise<string> {
    if (this.cached !== undefined && this.now() < this.cached.expiresAt - REFRESH_MARGIN_MS) return Promise.resolve(this.cached.token);
    this.inflight ??= this.exchange().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async sendOne(msg: PushMessage, bearer: string): Promise<PushTicket> {
    const res = await this.fetchFn(`https://fcm.googleapis.com/v1/projects/${this.opts.projectId}/messages:send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({
        message: {
          token: msg.to,
          data: { ...msg.data, title: msg.title, body: msg.body },
          android: { priority: 'HIGH', ttl: '86400s' },
        },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
    if (res.ok) {
      const name = (body as { name?: unknown } | undefined)?.name;
      return typeof name === 'string' && name !== '' ? { status: 'ok', id: name } : { status: 'error', code: 'fcm_bad_response' };
    }
    const err = (typeof body === 'object' && body !== null ? body : {}) as FcmErrorBody;
    const detail = errorDetailCodes(err);
    if ((res.status === 404 && detail.includes('UNREGISTERED')) || (res.status === 403 && detail.includes('SENDER_ID_MISMATCH'))) {
      return { status: 'error', code: 'DeviceNotRegistered' };
    }
    const status = err.error?.status;
    return { status: 'error', code: typeof status === 'string' && /^[A-Z_]{1,64}$/.test(status) ? status : `fcm_${res.status}` };
  }

  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    if (msgs.length === 0) return [];
    const bearer = await this.accessToken();
    const tickets: PushTicket[] = [];
    for (const m of msgs) tickets.push(await this.sendOne(m, bearer));
    return tickets;
  }

  /** FCM has no receipt API; acceptance by the send call is the only signal. */
  async receipts(_ids: string[]): Promise<Record<string, PushReceipt>> {
    return {};
  }
}

/** `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON_B64` (base64 of the service-account JSON): both empty means no FCM, one alone is an error. */
export function parseFcmEnv(
  source: Record<string, string | undefined>,
): { projectId: string; serviceAccount: FcmServiceAccount } | null {
  const projectId = source['FCM_PROJECT_ID'] ?? '';
  const b64 = source['FCM_SERVICE_ACCOUNT_JSON_B64'] ?? '';
  if (projectId === '' && b64 === '') return null;
  if (projectId === '' || b64 === '') {
    throw Object.assign(new Error('FCM_PROJECT_ID and FCM_SERVICE_ACCOUNT_JSON_B64 must be set together'), { code: 'FCM_ENV_INCOMPLETE' });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    throw Object.assign(new Error('FCM_SERVICE_ACCOUNT_JSON_B64 is not base64 of a JSON document'), { code: 'FCM_ENV_INVALID' });
  }
  const sa = parsed as { client_email?: unknown; private_key?: unknown; token_uri?: unknown };
  if (typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string' || sa.client_email === '' || sa.private_key === '') {
    throw Object.assign(new Error('FCM service account needs client_email and private_key'), { code: 'FCM_ENV_INVALID' });
  }
  return {
    projectId,
    serviceAccount: {
      client_email: sa.client_email,
      private_key: sa.private_key,
      ...(typeof sa.token_uri === 'string' && sa.token_uri !== '' ? { token_uri: sa.token_uri } : {}),
    },
  };
}
