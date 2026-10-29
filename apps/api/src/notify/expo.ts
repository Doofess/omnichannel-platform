// Expo push transport (plan 4, Task 6). The interface is what the dispatcher needs; `ExpoPushTransport` speaks Expo's HTTP
// API. Nothing here logs, and no error message carries a token, a message body or the access token.

export type PushTransportKind = 'expo' | 'fcm';
export type PushMessage = {
  to: string;
  /** Which provider the device registered with; the routing transport reads it and the Expo wire format never carries it. */
  transport: PushTransportKind;
  title: string;
  body: string;
  data: { notification_id: string; target_kind: string; target_id: string; branch_id: string };
};
export type PushTicket = { status: 'ok'; id: string } | { status: 'error'; code: string };
export type PushReceipt = { status: 'ok' } | { status: 'error'; code: string };

export interface PushTransport {
  /** One ticket per message, in order. Rejects when the request as a whole failed. */
  send(msgs: PushMessage[]): Promise<PushTicket[]>;
  /** Receipts by ticket id; ids Expo has no receipt for yet are absent. */
  receipts(ids: string[]): Promise<Record<string, PushReceipt>>;
}

const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const SEND_CHUNK = 100;
const RECEIPT_CHUNK = 1000;
/** Every request is bounded; a timeout rejects like any transport failure (the push backoff retries it). */
export const REQUEST_TIMEOUT_MS = 10_000;

type RawStatus = { status?: unknown; id?: unknown; details?: { error?: unknown } | null };

function errorCode(raw: RawStatus): string {
  const code = raw.details?.error;
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'unknown';
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class ExpoPushTransport implements PushTransport {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly accessToken?: string,
    private readonly timeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {}

  private async post(url: string, body: unknown): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (this.accessToken !== undefined && this.accessToken !== '') headers['Authorization'] = `Bearer ${this.accessToken}`;
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`expo push request failed: HTTP ${res.status}`);
    return res.json();
  }

  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    const tickets: PushTicket[] = [];
    for (const chunk of chunks(msgs, SEND_CHUNK)) {
      const wire = chunk.map(({ transport: _transport, ...rest }) => rest);
      const json = (await this.post(SEND_URL, wire)) as { data?: unknown };
      if (!Array.isArray(json.data) || json.data.length !== chunk.length) {
        throw new Error('expo push response does not match the request');
      }
      for (const raw of json.data as RawStatus[]) {
        tickets.push(
          raw.status === 'ok' && typeof raw.id === 'string'
            ? { status: 'ok', id: raw.id }
            : { status: 'error', code: errorCode(raw) },
        );
      }
    }
    return tickets;
  }

  async receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    const out: Record<string, PushReceipt> = {};
    for (const chunk of chunks(ids, RECEIPT_CHUNK)) {
      const json = (await this.post(RECEIPTS_URL, { ids: chunk })) as { data?: unknown };
      if (typeof json.data !== 'object' || json.data === null || Array.isArray(json.data)) {
        throw new Error('expo receipts response does not match the request');
      }
      for (const [id, raw] of Object.entries(json.data as Record<string, RawStatus>)) {
        out[id] = raw.status === 'ok' ? { status: 'ok' } : { status: 'error', code: errorCode(raw) };
      }
    }
    return out;
  }
}
