import type { Appointment, CreditRequest } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { isOwn, mayAskNoCharge, mayDecide, mayWithdraw, openOldestFirst, recentDecisions, requestAge, requestPowers } from '../src/requests.js';

const row = (o: Partial<CreditRequest> = {}): CreditRequest =>
  ({
    id: 'r', kind: 'free_workout', state: 'open', member: { member_id: 'm', display_name: 'M' }, partner: null, workout_kind: 'personal',
    appointment: null, reason: 'x', requested_by: { staff_id: 'other', display_name: 'O' }, requested_role: 'trainer', decided_by: null,
    decision_note: null, created_at: '2026-11-01T08:00:00Z', decided_at: null, sale_id: null, version: 1, ...o,
  }) as CreditRequest;

const MANAGER = requestPowers(['requests.decide_free_workout', 'requests.decide_no_charge', 'credits.grant_free_workout', 'credits.cancel_no_charge']);
const VICE = requestPowers(['requests.decide_free_workout', 'credits.grant_free_workout', 'credits.request_no_charge']);
const RECEPTION = requestPowers(['credits.request_free_workout']);
const TRAINER = requestPowers(['credits.request_free_workout', 'credits.request_no_charge']);

describe('requestPowers', () => {
  it('no list means no power', () => {
    expect(Object.values(requestPowers(undefined)).every((v) => v === false)).toBe(true);
  });
  it('a receptionist can only ask for a free workout', () => {
    expect(RECEPTION).toEqual({ decideFree: false, decideNoCharge: false, requestFree: true, requestNoCharge: false, giveFree: false, cancelNoCharge: false });
  });
  it('a vice manager decides and gives free workouts, asks for no-charge, but does not decide it', () => {
    expect(VICE).toMatchObject({ decideFree: true, giveFree: true, requestNoCharge: true, decideNoCharge: false });
  });
});

describe('mayDecide', () => {
  it('never on an own row', () => {
    expect(mayDecide(row({ requested_by: { staff_id: 's1', display_name: 'S' } }), MANAGER, 's1')).toBe(false);
  });
  it('not on a closed row or an unknown kind', () => {
    expect(mayDecide(row({ state: 'approved' }), MANAGER, 's1')).toBe(false);
    expect(mayDecide(row({ kind: 'mystery' }), MANAGER, 's1')).toBe(false);
  });
  it('no-charge needs the no-charge decide power', () => {
    expect(mayDecide(row({ kind: 'no_charge_cancel' }), MANAGER, 's1')).toBe(true);
    expect(mayDecide(row({ kind: 'no_charge_cancel' }), VICE, 's1')).toBe(false);
    expect(mayDecide(row(), VICE, 's1')).toBe(true);
  });
});

describe('mayWithdraw', () => {
  const own = row({ requested_by: { staff_id: 's1', display_name: 'S' } });
  it('own open row in the filing role with the power', () => {
    expect(mayWithdraw(own, TRAINER, 's1', 'trainer')).toBe(true);
    expect(isOwn(own, 's1')).toBe(true);
  });
  it('not in another role, without the power (D314), on a closed row or another person row', () => {
    expect(mayWithdraw(own, TRAINER, 's1', 'manager')).toBe(false);
    expect(mayWithdraw(own, requestPowers([]), 's1', 'trainer')).toBe(false);
    expect(mayWithdraw({ ...own, state: 'rejected' }, TRAINER, 's1', 'trainer')).toBe(false);
    expect(mayWithdraw(row(), TRAINER, 's1', 'trainer')).toBe(false);
  });
});

describe('requestAge', () => {
  const at = (s: string) => Temporal.Instant.from(s);
  it('counts Jerusalem calendar days, not 24 h', () => {
    expect(requestAge('2026-11-03T22:30:00Z', at('2026-11-04T08:00:00Z'))).toEqual({ unit: 'today' });
    expect(requestAge('2026-11-02T08:00:00Z', at('2026-11-03T08:00:00Z'))).toEqual({ unit: 'yesterday' });
    expect(requestAge('2026-11-02T08:00:00Z', at('2026-11-04T08:00:00Z'))).toEqual({ unit: 'days', n: 2 });
  });
  it('holds across the end of DST on 2026-10-25', () => {
    expect(requestAge('2026-10-24T20:30:00Z', at('2026-10-26T08:00:00Z'))).toEqual({ unit: 'days', n: 2 });
    expect(requestAge('2026-10-25T21:30:00Z', at('2026-10-26T08:00:00Z'))).toEqual({ unit: 'yesterday' });
  });
});

describe('ordering', () => {
  it('open rows run oldest first', () => {
    const out = openOldestFirst([row({ id: 'b', created_at: '2026-11-02T00:00:00Z' }), row({ id: 'a', created_at: '2026-11-01T00:00:00Z' })]);
    expect(out.map((r) => r.id)).toEqual(['a', 'b']);
  });
  it('recent decisions merge newest first and stop at 20', () => {
    const mk = (n: number, s: string) => row({ id: `${s}${n}`, state: s, decided_at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString() });
    const a = Array.from({ length: 15 }, (_, i) => mk(i, 'approved'));
    const r = Array.from({ length: 15 }, (_, i) => mk(i + 20, 'rejected'));
    const out = recentDecisions(a, r);
    expect(out).toHaveLength(20);
    expect(out[0]!.id).toBe('rejected34');
  });
});

describe('mayAskNoCharge', () => {
  const appt = (kind: string, source: string) =>
    ({ provider: { staff_id: 'p', kind }, credit: { source, returned: false } }) as Pick<Appointment, 'provider' | 'credit'>;
  it('a trainer session funded by a package, for a role that asks', () => {
    expect(mayAskNoCharge(appt('trainer', 'package'), TRAINER)).toBe(true);
  });
  it('not an override credit, a consultant meeting, a manager or a receptionist', () => {
    expect(mayAskNoCharge(appt('trainer', 'manager_override'), TRAINER)).toBe(false);
    expect(mayAskNoCharge(appt('consultant', 'package'), TRAINER)).toBe(false);
    expect(mayAskNoCharge(appt('trainer', 'package'), MANAGER)).toBe(false);
    expect(mayAskNoCharge(appt('trainer', 'package'), RECEPTION)).toBe(false);
  });
});
