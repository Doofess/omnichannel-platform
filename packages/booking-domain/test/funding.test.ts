import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { selectFundingPackage, selectCouplesFunding, creditSummary, type FundingPackage, type PackageKind } from '../src/index.js';

const SESSION = Temporal.PlainDate.from('2026-11-10');

function pkg(
  id: string,
  o: { count?: number; used?: number; expiresOn?: string | null; purchasedAt?: string | null; kind?: PackageKind } = {},
): FundingPackage {
  return {
    id,
    kind: o.kind ?? 'personal',
    count: o.count ?? 10,
    used: o.used ?? 0,
    expiresOn: o.expiresOn ? Temporal.PlainDate.from(o.expiresOn) : null,
    purchasedAt: o.purchasedAt ? Temporal.Instant.from(o.purchasedAt) : null,
  };
}

describe('selectFundingPackage', () => {
  it('earliest_expiry_first', () => {
    const r = selectFundingPackage(
      [pkg('A', { expiresOn: '2026-12-31' }), pkg('B', { expiresOn: '2026-11-30' })],
      SESSION,
    );
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('no_expiry_last', () => {
    const r = selectFundingPackage([pkg('A'), pkg('B', { expiresOn: '2027-06-01' })], SESSION);
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('inclusive_expiry_day', () => {
    const p = [pkg('A', { expiresOn: '2026-11-10' })];
    expect(selectFundingPackage(p, SESSION)).toEqual({ ok: true, packageId: 'A' });
    expect(selectFundingPackage(p, Temporal.PlainDate.from('2026-11-11'))).toEqual({
      ok: false,
      code: 'PACKAGE_EXPIRED',
    });
  });
  it('older_purchase_breaks_equal_expiry', () => {
    const r = selectFundingPackage(
      [
        pkg('A', { expiresOn: '2026-12-31', purchasedAt: '2026-09-02T10:00:00Z' }),
        pkg('B', { expiresOn: '2026-12-31', purchasedAt: '2026-09-01T10:00:00Z' }),
      ],
      SESSION,
    );
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('older_purchase_breaks_two_no_expiry', () => {
    const r = selectFundingPackage(
      [pkg('A', { purchasedAt: '2026-09-02T10:00:00Z' }), pkg('B', { purchasedAt: '2026-09-01T10:00:00Z' })],
      SESSION,
    );
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('uuid_breaks_identical_purchase_time', () => {
    const hi = '00000000-0000-4000-8000-000000000002';
    const lo = '00000000-0000-4000-8000-000000000001';
    const o = { expiresOn: '2026-12-31', purchasedAt: '2026-09-01T10:00:00Z' };
    expect(selectFundingPackage([pkg(hi, o), pkg(lo, o)], SESSION)).toEqual({ ok: true, packageId: lo });
  });
  it('unknown_purchase_order_is_unresolved', () => {
    const r = selectFundingPackage(
      [pkg('A', { expiresOn: '2026-12-31' }), pkg('B', { expiresOn: '2026-12-31', purchasedAt: '2026-09-01T10:00:00Z' })],
      SESSION,
    );
    expect(r).toEqual({ ok: false, code: 'POLICY_UNRESOLVED' });
  });
  it('null_purchase_without_tie_is_fine', () => {
    const r = selectFundingPackage(
      [pkg('A', { expiresOn: '2026-12-31', purchasedAt: '2026-09-01T10:00:00Z' }), pkg('B', { expiresOn: '2026-11-30' })],
      SESSION,
    );
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('exhausted_packages_skipped', () => {
    const r = selectFundingPackage(
      [pkg('A', { count: 5, used: 5, expiresOn: '2026-11-15' }), pkg('B', { expiresOn: '2026-12-31' })],
      SESSION,
    );
    expect(r).toEqual({ ok: true, packageId: 'B' });
  });
  it('no_packages_or_all_exhausted_is_no_credit', () => {
    expect(selectFundingPackage([], SESSION)).toEqual({ ok: false, code: 'NO_CREDIT' });
    expect(selectFundingPackage([pkg('A', { count: 3, used: 3 })], SESSION)).toEqual({
      ok: false,
      code: 'NO_CREDIT',
    });
  });
});

describe('creditSummary (D135)', () => {
  it('splits available and expired-unused credit; expiry day is inclusive', () => {
    const pkgs = [
      pkg('a', { count: 5, used: 2, expiresOn: '2027-01-10' }),
      pkg('b', { count: 3, used: 0, expiresOn: '2027-01-09' }),
      pkg('c', { count: 4, used: 4, expiresOn: null }),
    ];
    expect(creditSummary(pkgs, Temporal.PlainDate.from('2027-01-10'))).toEqual({ available: 3, expiredUnused: 3, bought: true });
  });
  it('creditSummary marks bought for a used-up package and not for none', () => {
    const today = Temporal.PlainDate.from('2027-01-10');
    expect(creditSummary([pkg('a', { count: 4, used: 4 })], today)).toMatchObject({ available: 0, bought: true });
    expect(creditSummary([], today)).toEqual({ available: 0, expiredUnused: 0, bought: false });
    expect(creditSummary([pkg('c', { kind: 'couples' })], today)).toMatchObject({ bought: false });
  });
  it('creditSummary marks bought for an expired package', () => {
    const today = Temporal.PlainDate.from('2027-01-10');
    expect(creditSummary([pkg('a', { count: 4, used: 4, expiresOn: '2027-01-01' })], today)).toMatchObject({
      available: 0,
      expiredUnused: 0,
      bought: true,
    });
  });
});

describe('couples packages', () => {
  const personal = pkg('P', { kind: 'personal', count: 5 });
  const couples = pkg('C', { kind: 'couples', count: 2 });
  it('selects only the requested kind', () => {
    expect(selectFundingPackage([personal, couples], SESSION, 'couples')).toEqual({ ok: true, packageId: 'C' });
    expect(selectFundingPackage([personal, couples], SESSION)).toEqual({ ok: true, packageId: 'P' });
    expect(selectFundingPackage([personal], SESSION, 'couples')).toEqual({ ok: false, code: 'NO_CREDIT' });
  });
  it('creditSummary filters by kind', () => {
    expect(creditSummary([personal, couples], SESSION, 'couples')).toEqual({ available: 2, expiredUnused: 0, bought: true });
    expect(creditSummary([personal, couples], SESSION)).toEqual({ available: 5, expiredUnused: 0, bought: true });
  });
  it('selectCouplesFunding reports both sides even when one fails', () => {
    expect(selectCouplesFunding([couples], [], SESSION)).toEqual({
      a: { ok: true, packageId: 'C' },
      b: { ok: false, code: 'NO_CREDIT' },
    });
  });
});

describe('counselling funding', () => {
  it('selectFundingPackage_counselling_ignores_personal_packages', () => {
    const pk = [pkg('P', { kind: 'personal' }), pkg('C', { kind: 'counselling', count: 3 })];
    expect(selectFundingPackage(pk, SESSION, 'counselling')).toEqual({ ok: true, packageId: 'C' });
    expect(selectFundingPackage([pkg('P', { kind: 'personal' })], SESSION, 'counselling')).toEqual({
      ok: false,
      code: 'NO_CREDIT',
    });
  });
});
