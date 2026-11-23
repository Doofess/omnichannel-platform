import { describe, it, expect } from 'vitest';
import { ERROR_HTTP_STATUS, DomainError } from '../src/index.js';

describe('error catalogue (§6)', () => {
  it('maps representative codes to their HTTP status', () => {
    expect(ERROR_HTTP_STATUS.SLOT_UNAVAILABLE).toBe(409);
    expect(ERROR_HTTP_STATUS.OUTSIDE_BRANCH_HOURS).toBe(422);
    expect(ERROR_HTTP_STATUS.MEMBER_SELF_BOOKING_OVERLAP).toBe(409);
    expect(ERROR_HTTP_STATUS.APPOINTMENT_IN_PAST).toBe(409);
    expect(ERROR_HTTP_STATUS.OPERATION_EXPIRED).toBe(410);
    expect(ERROR_HTTP_STATUS.RATE_LIMITED).toBe(429);
    expect(ERROR_HTTP_STATUS.CONFIGURATION_INCOMPLETE).toBe(503);
    expect(ERROR_HTTP_STATUS.INVALID_LOCAL_TIME).toBe(400);
    expect(ERROR_HTTP_STATUS.STAFF_PHONE_MISMATCH).toBe(403);
    expect(ERROR_HTTP_STATUS.PRICE_TAKEN).toBe(409);
    expect(ERROR_HTTP_STATUS.PRICE_RETIRED).toBe(409);
    expect(ERROR_HTTP_STATUS.NAME_INVALID).toBe(400);
  });
  it('contains every §6 code exactly once', () => {
    expect(Object.keys(ERROR_HTTP_STATUS)).toHaveLength(126);
  });
  it('couples codes take their counterpart statuses', () => {
    expect(ERROR_HTTP_STATUS.PARTNER_INACTIVE).toBe(ERROR_HTTP_STATUS.MEMBER_INACTIVE);
    expect(ERROR_HTTP_STATUS.PARTNER_NO_CREDIT).toBe(ERROR_HTTP_STATUS.NO_CREDIT);
    expect(ERROR_HTTP_STATUS.PARTNER_PACKAGE_EXPIRED).toBe(ERROR_HTTP_STATUS.PACKAGE_EXPIRED);
    expect(ERROR_HTTP_STATUS.PARTNER_OVERLAP).toBe(ERROR_HTTP_STATUS.MEMBER_SELF_BOOKING_OVERLAP);
    for (const c of ['COUPLE_REQUIRED', 'MEMBER_ALREADY_LINKED', 'COUPLE_TRAINER_MISMATCH', 'COUPLE_HAS_FUTURE_SESSIONS'] as const) {
      expect(ERROR_HTTP_STATUS[c]).toBe(409);
    }
  });
  it('moving a client to staff needs confirmation (409); a member whose number became staff is refused (403) (D500)', () => {
    expect(ERROR_HTTP_STATUS.CLIENT_MOVE_CONFIRMATION_REQUIRED).toBe(409);
    expect(ERROR_HTTP_STATUS.MEMBER_NOW_STAFF).toBe(403);
  });
  it('an inactive member cannot be linked: 422 (D324)', () => {
    expect(ERROR_HTTP_STATUS.COUPLE_MEMBER_INACTIVE).toBe(422);
  });
  it('counselling and couple-request codes are 409', () => {
    for (const c of [
      'CONSULTANT_REQUIRED',
      'CONSULTANT_CONFIRMATION_REQUIRED',
      'COUPLE_REQUEST_OPEN',
      'COUPLE_REQUEST_CLOSED',
      'COUPLE_REQUEST_ANSWERED',
    ] as const) {
      expect(ERROR_HTTP_STATUS[c]).toBe(409);
    }
  });
  it('credit request codes: closed is 409, deciding your own is 403', () => {
    expect(ERROR_HTTP_STATUS.REQUEST_CLOSED).toBe(409);
    expect(ERROR_HTTP_STATUS.REQUEST_OWN).toBe(403);
  });
  it('DomainError carries its code', () => {
    const e = new DomainError('NO_CREDIT');
    expect(e.code).toBe('NO_CREDIT');
    expect(e).toBeInstanceOf(Error);
  });
});
