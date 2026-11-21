import { Temporal } from 'temporal-polyfill';
import type { PackageKind } from './kinds.js';

export type FundingPackage = {
  id: string;
  kind: PackageKind;
  count: number;
  used: number;
  expiresOn: Temporal.PlainDate | null;
  purchasedAt: Temporal.Instant | null;
};

export type FundingResult =
  | { ok: true; packageId: string }
  | { ok: false; code: 'NO_CREDIT' | 'PACKAGE_EXPIRED' | 'POLICY_UNRESOLVED' };

function compareExpiry(a: FundingPackage, b: FundingPackage): number {
  if (a.expiresOn === null && b.expiresOn === null) return 0;
  if (a.expiresOn === null) return 1;
  if (b.expiresOn === null) return -1;
  return Temporal.PlainDate.compare(a.expiresOn, b.expiresOn);
}

function comparePurchase(a: FundingPackage, b: FundingPackage): number {
  if (a.purchasedAt === null && b.purchasedAt === null) return 0;
  if (a.purchasedAt === null) return 1;
  if (b.purchasedAt === null) return -1;
  return Temporal.Instant.compare(a.purchasedAt, b.purchasedAt);
}

function compareId(a: FundingPackage, b: FundingPackage): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Funding order (D132/D135/D148): expiry ascending (none last), then purchase time, then id. */
export function selectFundingPackage(
  packages: readonly FundingPackage[],
  sessionStartLocalDate: Temporal.PlainDate,
  kind: PackageKind = 'personal',
): FundingResult {
  const withCredit = packages.filter((p) => p.kind === kind && p.count - p.used > 0);
  if (withCredit.length === 0) return { ok: false, code: 'NO_CREDIT' };

  const eligible = withCredit.filter(
    (p) => p.expiresOn === null || Temporal.PlainDate.compare(sessionStartLocalDate, p.expiresOn) <= 0,
  );
  if (eligible.length === 0) return { ok: false, code: 'PACKAGE_EXPIRED' };

  const sorted = [...eligible].sort(
    (a, b) => compareExpiry(a, b) || comparePurchase(a, b) || compareId(a, b),
  );
  const first = sorted[0]!;
  const tied = sorted.filter((p) => compareExpiry(first, p) === 0);
  if (tied.length > 1 && tied.some((p) => p.purchasedAt === null)) {
    return { ok: false, code: 'POLICY_UNRESOLVED' };
  }
  return { ok: true, packageId: first.id };
}

/** Remaining workouts (and whether any package of the kind exists, used up or expired included) split into usable today and unused on expired packages; expiry day is inclusive (D135). */
export function creditSummary(
  packages: readonly FundingPackage[],
  today: Temporal.PlainDate,
  kind: PackageKind = 'personal',
): { available: number; expiredUnused: number; bought: boolean } {
  let available = 0;
  let expiredUnused = 0;
  let bought = false;
  for (const p of packages) {
    if (p.kind !== kind) continue;
    bought = true;
    const left = p.count - p.used;
    if (p.expiresOn !== null && Temporal.PlainDate.compare(p.expiresOn, today) < 0) expiredUnused += left;
    else available += left;
  }
  return { available, expiredUnused, bought };
}

/** Both partners' couples funding (D205); each side is reported even when the other fails. */
export function selectCouplesFunding(
  a: readonly FundingPackage[],
  b: readonly FundingPackage[],
  sessionStartLocalDate: Temporal.PlainDate,
): { a: FundingResult; b: FundingResult } {
  return {
    a: selectFundingPackage(a, sessionStartLocalDate, 'couples'),
    b: selectFundingPackage(b, sessionStartLocalDate, 'couples'),
  };
}
