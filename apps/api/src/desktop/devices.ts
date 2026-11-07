import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DomainError } from '@omni/booking-domain';
import type { Tx } from '../db/client.js';

/** A remembered PC stays remembered this long after its last full, quick or PIN sign-in (D255 as revised by the phone sign-in design). */
export const DESKTOP_DEVICE_TTL_DAYS = 90;
export const DESKTOP_DEVICE_TTL_SECONDS = DESKTOP_DEVICE_TTL_DAYS * 24 * 60 * 60;

/** 32 random bytes as 43 base64url characters. Sent only in request bodies; the server keeps `deviceDigest` of it. */
export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

/** sha256 of the token, the 32 bytes stored in app.desktop_devices.token_digest. The token has 256 bits, so no salt. */
export function deviceDigest(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/**
 * Issues a remembered-device row for `token` in the transaction that registers the Windows session just minted for the
 * account (a code or desk sign-in). The database needs the session to have proved a code within ten minutes and the
 * account to hold a staff grant. Returns the device's expiry.
 */
export async function issueDeviceInTx(tx: Tx, accountId: string, sessionId: string, installId: string, token: string): Promise<string> {
  const rows = await tx.execute<{ expires_at: string }>(sql`
    select app.desktop_device_issue_for(${accountId}::uuid, ${sessionId}::uuid, ${installId.toLowerCase()}::uuid,
                                        ${deviceDigest(token)}::bytea, make_interval(secs => ${DESKTOP_DEVICE_TTL_SECONDS}))::text as expires_at`);
  const expires = rows[0]?.expires_at;
  if (expires === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
  return new Date(expires).toISOString();
}
