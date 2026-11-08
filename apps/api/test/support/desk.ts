import { createHash } from 'node:crypto';
import { owner } from '../../../../tests/integration/db/support/db.js';

/**
 * The id of the desk request a pickup token opened. The staff list shows no reference (the staff member types the one the
 * person reads out), so a test finds its request by the digest of the token the open call returned, as the poll does.
 */
export async function requestIdOf(pickupToken: string): Promise<string> {
  const digest = createHash('sha256').update(pickupToken).digest();
  const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${digest}`;
  if (row === undefined) throw new Error('no desk request for that pickup token');
  return row['id'] as string;
}
