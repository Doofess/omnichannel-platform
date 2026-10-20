import type { Context } from 'hono';
import type { AppEnv } from '../app.js';

export interface OkOptions {
  status?: number;
  operationId?: string;
}

// Success envelope (§5.1): {data, operation_id?, request_id}.
export function ok(c: Context<AppEnv>, data: unknown, opts: OkOptions = {}): Response {
  const body: Record<string, unknown> = { data };
  if (opts.operationId !== undefined) body.operation_id = opts.operationId;
  body.request_id = c.get('requestId');
  return c.json(body, (opts.status ?? 200) as 200);
}

export interface PageInfo {
  next_cursor: string | null;
  has_more: boolean;
  as_of: string;
  /** Inbox only: where the next `since` poll starts, early enough to catch rows committed after this read. */
  next_since?: string;
}

// List envelope (§5.1): {data: [...], page: {next_cursor, has_more, as_of}, request_id}.
export function okList(c: Context<AppEnv>, data: readonly unknown[], page: PageInfo): Response {
  return c.json({ data, page, request_id: c.get('requestId') }, 200);
}
