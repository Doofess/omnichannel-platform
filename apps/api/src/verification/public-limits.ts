import { sql } from 'drizzle-orm';
import type { AppDeps } from '../app.js';
import type { Tx } from '../db/client.js';
import { RetryableError } from '../http/problem.js';

// Limits for the routes that have no session (phone sign-in server plan). Every number here is a plan-time default
// recorded in plan task 8; change them here and nowhere else. A limit is a bucket, a maximum and a rolling window:
// the key (an address digest, a phone digest, or one fixed byte for a global limit) is chosen by the route.

export type PublicLimitName =
  | 'codeIpHour'
  | 'codeIpDay'
  | 'codeGlobalHour'
  | 'sendGlobalDay'
  | 'checkIpHour'
  | 'deskIpHour'
  | 'deskPhoneHour'
  | 'deskPollToken'
  | 'pinIpTenMinutes'
  | 'pinDevice';

export type PublicLimit = { bucket: string; max: number; windowSeconds: number };

export const PUBLIC_LIMITS: Record<PublicLimitName, PublicLimit> = {
  codeIpHour: { bucket: 'code_ip_hour', max: 30, windowSeconds: 3600 },
  codeIpDay: { bucket: 'code_ip_day', max: 100, windowSeconds: 86400 },
  codeGlobalHour: { bucket: 'code_global_hour', max: 1000, windowSeconds: 3600 },
  /** A send budget: spent only when a code is really sent. */
  sendGlobalDay: { bucket: 'send_global_day', max: 2000, windowSeconds: 86400 },
  checkIpHour: { bucket: 'check_ip_hour', max: 60, windowSeconds: 3600 },
  deskIpHour: { bucket: 'desk_ip_hour', max: 10, windowSeconds: 3600 },
  /** Keyed by the phone and the address, so one address cannot use up a number's desk quota for everyone. */
  deskPhoneHour: { bucket: 'desk_phone_hour', max: 5, windowSeconds: 3600 },
  deskPollToken: { bucket: 'desk_poll_token', max: 1, windowSeconds: 3 },
  pinIpTenMinutes: { bucket: 'pin_ip_10m', max: 30, windowSeconds: 600 },
  pinDevice: { bucket: 'pin_device', max: 1, windowSeconds: 2 },
};

/** The defaults with the app's overrides on top (tests give each app its own buckets). */
export function limitsFor(deps: Pick<AppDeps, 'publicLimits'>): Record<PublicLimitName, PublicLimit> {
  return { ...PUBLIC_LIMITS, ...deps.publicLimits };
}

/** Takes one event, or throws RATE_LIMITED with the seconds to wait (sent as Retry-After). */
export async function takePublicLimit(tx: Tx, limit: PublicLimit, key: Buffer): Promise<void> {
  const rows = await tx.execute<{ wait: number }>(
    sql`select app.public_limit_take(${limit.bucket}, ${key}::bytea, ${limit.max}::int,
                                      make_interval(secs => ${limit.windowSeconds}::int)) as wait`,
  );
  const wait = Number(rows[0]?.wait ?? 0);
  if (wait > 0) throw new RetryableError('RATE_LIMITED', wait, 'Too many requests');
}

/** Spends from a budget: the count in the window after spending, or null when the budget is used up. Never throws for it. */
export async function spendPublicBudget(tx: Tx, limit: PublicLimit, key: Buffer): Promise<number | null> {
  const rows = await tx.execute<{ used: number | null }>(
    sql`select app.public_limit_spend(${limit.bucket}, ${key}::bytea, ${limit.max}::int,
                                       make_interval(secs => ${limit.windowSeconds}::int)) as used`,
  );
  const used = rows[0]?.used;
  return used === null || used === undefined ? null : Number(used);
}
