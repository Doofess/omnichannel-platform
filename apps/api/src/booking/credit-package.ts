import { ROLE } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import type { AppointmentRow, Viewer } from './load.js';

/**
 * Staff-only package detail of one funded appointment side (S19, D532): which session of its package it is, and the
 * package's count, use and expiry. `free` is true for a free-workout package.
 */
export type PackageDetail = { number: number; count: number; used: number; expires_on: string | null; free: boolean };

/**
 * Adds `package_detail` to `credit` and `partner_credit` of one appointment projection. Only staff get it, never a
 * history read (D133) and never for a returned workout or a manager override (those have no session number).
 *
 * The query runs in the request's transaction, so row security decides what is readable (a receptionist reads only
 * counselling packages); a package the viewer cannot read yields no row and so no detail, and the apps fall back to
 * "from a package". An acting trainer also gets it only for a member they train now: row security still shows a
 * trainer the packages of anyone they once provided a session for (D380), but after a hand-off the package details
 * belong to the new trainer (D133), side by side for a couples session. `free` needs the package's sale to be readable.
 *
 * The number is booking order: the package's used count at import, plus the rank of this consume among the package's
 * consumes that were not returned (ordered by creation, then id). A move changes nothing, a returned workout frees its
 * place so later sessions move down, and numbers never repeat.
 */
export async function withPackageDetails(
  tx: Tx,
  row: AppointmentRow,
  viewer: Viewer,
  out: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (viewer.role === 'member' || out['history'] === true) return out;
  const sides: [string, string | null][] = [
    ['credit', row.credit_entry_id],
    ['partner_credit', row.credit_partner_entry_id],
  ];
  for (const [key, entryId] of sides) {
    const credit = out[key] as { source?: string; returned?: boolean } | undefined;
    if (credit === undefined || credit.source !== 'package' || credit.returned !== false || entryId === null) continue;
    const found = await detailOf(tx, entryId);
    if (found !== undefined) out[key] = { ...credit, package_detail: found };
  }
  return out;
}

async function detailOf(tx: Tx, entryId: string): Promise<PackageDetail | undefined> {
  const rows = await tx.execute<{ number: number; count: number; used: number; expires_on: string | null; free: boolean }>(sql`
    select (coalesce((select -sum(l.delta) from app.credit_ledger l
                       where l.package_id = p.id and l.entry_kind = 'import_used'), 0)
            + (select count(*) from app.credit_ledger l
                where l.package_id = p.id and l.entry_kind = 'consume'
                  and not exists (select 1 from app.credit_ledger r where r.reverses_entry_id = l.id)
                  and (l.created_at, l.id) <= (c.created_at, c.id)))::int as number,
           p.count::int as count, p.used::int as used, p.expires_on::text as expires_on,
           coalesce((select s.source = 'free_workout' from app.package_sales s where s.id = p.sale_id), false) as free
    from app.credit_ledger c
    join app.workout_packages p on p.id = c.package_id
    where c.id = ${entryId}::uuid
      and (app.ctx_role() <> ${ROLE.trainer} or app.actor_trains_member(c.member_id))`);
  const r = rows[0];
  return r === undefined ? undefined : { number: r.number, count: r.count, used: r.used, expires_on: r.expires_on, free: r.free };
}
