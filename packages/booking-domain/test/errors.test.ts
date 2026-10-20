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
  });
  it('contains every §6 code exactly once', () => {
    expect(Object.keys(ERROR_HTTP_STATUS)).toHaveLength(71);
  });
  it('DomainError carries its code', () => {
    const e = new DomainError('NO_CREDIT');
    expect(e.code).toBe('NO_CREDIT');
    expect(e).toBeInstanceOf(Error);
  });
});
