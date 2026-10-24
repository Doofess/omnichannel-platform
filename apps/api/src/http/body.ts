import { DomainError } from '@omni/booking-domain';
import type { Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app.js';
import { InvalidRequestError } from './problem.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A request id in a body. The pattern is case-insensitive, so the id is lowercased here once: Postgres returns ids in
 * lowercase and the business code compares them with `===` (couples partner matching).
 */
export const uuidField = z.string().regex(UUID, 'Must be a UUID.').transform((v) => v.toLowerCase());

/** The request body as a JSON object; anything else is INVALID_REQUEST. */
export async function jsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new DomainError('INVALID_REQUEST');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new DomainError('INVALID_REQUEST');
  return raw as Record<string, unknown>;
}

/**
 * Like `jsonObject`, but an empty body is `{}`. For commands whose body is entirely optional.
 */
export async function optionalJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.trim() === '') return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new DomainError('INVALID_REQUEST');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new DomainError('INVALID_REQUEST');
  return raw as Record<string, unknown>;
}

/**
 * Parses a body with a (strict) zod schema. Failures are INVALID_REQUEST with `field_errors`; an unknown key is
 * reported under its own name so a client sees which field was refused.
 */
export function parseBody<S extends z.ZodType>(body: Record<string, unknown>, schema: S): z.output<S> {
  return parseWith(body, schema, 'Unknown field.');
}

/** Like `parseBody`, for a query string; an unknown parameter is named the same way. */
export function parseQuery<S extends z.ZodType>(query: Record<string, string>, schema: S): z.output<S> {
  return parseWith(query, schema, 'Unknown query parameter.');
}

// Zod issue messages never carry the input value, so a refused secret (a one-time code) is not echoed in field_errors.
function parseWith<S extends z.ZodType>(input: unknown, schema: S, unknownMessage: string): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new InvalidRequestError(
    r.error.issues.flatMap((i) =>
      i.code === 'unrecognized_keys'
        ? i.keys.map((k) => ({ field: [...i.path, k].join('.'), message: unknownMessage }))
        : [{ field: i.path.join('.'), message: i.message }],
    ),
  );
}

export function stringField(body: Record<string, unknown>, name: string): string {
  const v = body[name];
  if (typeof v !== 'string') throw new DomainError('INVALID_REQUEST');
  return v;
}

/** A path id: anything that is not a UUID cannot name a row, so it is NOT_FOUND. */
export function idParam(c: Context<AppEnv>): string {
  const id = c.req.param('id');
  if (id === undefined || !UUID.test(id)) throw new DomainError('NOT_FOUND');
  return id.toLowerCase();
}

/** The caller's own access token, passed on to Supabase Auth (it acts as the user). */
export function bearerToken(c: Context<AppEnv>): string {
  const m = /^Bearer +(\S+)$/i.exec(c.req.header('authorization') ?? '');
  if (m?.[1] === undefined) throw new DomainError('UNAUTHENTICATED');
  return m[1];
}
