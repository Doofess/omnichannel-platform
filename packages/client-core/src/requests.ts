import type { Appointment, CreditRequest } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';

// Who may see, decide, withdraw, give and ask for credit requests (plan 34). Every gate is a pure function of the
// acting role's permission list from /me and the own staff id; never a role literal.

const TZ = 'Asia/Jerusalem';

export type RequestPowers = {
  decideFree: boolean;
  decideNoCharge: boolean;
  requestFree: boolean;
  requestNoCharge: boolean;
  giveFree: boolean;
  cancelNoCharge: boolean;
};

export function requestPowers(permissions: readonly string[] | undefined): RequestPowers {
  const has = (p: string): boolean => permissions?.includes(p) ?? false;
  return {
    decideFree: has('requests.decide_free_workout'),
    decideNoCharge: has('requests.decide_no_charge'),
    requestFree: has('credits.request_free_workout'),
    requestNoCharge: has('credits.request_no_charge'),
    giveFree: has('credits.grant_free_workout'),
    cancelNoCharge: has('credits.cancel_no_charge'),
  };
}

/** Whether the acting role has a requests list at all (it decides or files at least one kind). */
export function seesRequests(p: RequestPowers): boolean {
  return p.decideFree || p.decideNoCharge || p.requestFree || p.requestNoCharge;
}

export function isOwn(r: Pick<CreditRequest, 'requested_by'>, ownStaffId: string | undefined): boolean {
  return ownStaffId !== undefined && r.requested_by.staff_id === ownStaffId;
}

/** Approve and reject: an open row of a known kind the role may decide, never one's own (D313). */
export function mayDecide(
  r: Pick<CreditRequest, 'kind' | 'state' | 'requested_by'>,
  p: RequestPowers,
  ownStaffId: string | undefined,
): boolean {
  if (r.state !== 'open' || isOwn(r, ownStaffId)) return false;
  if (r.kind === 'free_workout') return p.decideFree;
  if (r.kind === 'no_charge_cancel') return p.decideNoCharge;
  return false;
}

/** Withdraw: an own open row, in the role it was filed in, while that role still holds the request power (D314). */
export function mayWithdraw(
  r: Pick<CreditRequest, 'kind' | 'state' | 'requested_by' | 'requested_role'>,
  p: RequestPowers,
  ownStaffId: string | undefined,
  actingRole: string,
): boolean {
  if (r.state !== 'open' || !isOwn(r, ownStaffId) || r.requested_role !== actingRole) return false;
  if (r.kind === 'free_workout') return p.requestFree;
  if (r.kind === 'no_charge_cancel') return p.requestNoCharge;
  return false;
}

const day = (iso: string): Temporal.PlainDate => Temporal.Instant.from(iso).toZonedDateTimeISO(TZ).toPlainDate();

/** The age of a request in whole Asia/Jerusalem calendar days. */
export function requestAge(
  createdAt: string,
  now: Temporal.Instant,
): { unit: 'today' } | { unit: 'yesterday' } | { unit: 'days'; n: number } {
  const n = Math.max(0, day(createdAt).until(now.toZonedDateTimeISO(TZ).toPlainDate(), { largestUnit: 'days' }).days);
  if (n === 0) return { unit: 'today' };
  if (n === 1) return { unit: 'yesterday' };
  return { unit: 'days', n };
}

export function openOldestFirst(rs: readonly CreditRequest[]): CreditRequest[] {
  return [...rs].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** Approved and rejected merged, newest decision first, at most 20. */
export function recentDecisions(approved: readonly CreditRequest[], rejected: readonly CreditRequest[]): CreditRequest[] {
  const t = (r: CreditRequest): number => (r.decided_at ? Date.parse(r.decided_at) : 0);
  return [...approved, ...rejected].sort((a, b) => t(b) - t(a)).slice(0, 20);
}

/** A trainer session whose credit is a package credit, for a role that asks (a manager returns it directly). */
export function mayAskNoCharge(appt: Pick<Appointment, 'provider' | 'credit'>, p: RequestPowers): boolean {
  return p.requestNoCharge && !p.cancelNoCharge && appt.provider.kind === 'trainer' && appt.credit?.source === 'package';
}
