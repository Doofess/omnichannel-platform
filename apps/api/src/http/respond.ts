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
