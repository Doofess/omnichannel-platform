import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { DomainError, allowedActions, assertCan, type Actor, type ApptFacts } from '../src/index.js';

const START = Temporal.Instant.from('2026-11-10T10:00:00Z');
const BEFORE = START.subtract({ hours: 2 });
const AFTER = START.add({ minutes: 1 });

const actor = (role: Actor['role'], over: Partial<Actor> = {}): Actor => ({
  role,
  staffId: role === 'member' ? null : `${role}-1`,
  memberId: role === 'member' ? 'm1' : null,
  trainsMember: false,
  ...over,
});

const session = (over: Partial<ApptFacts> = {}): ApptFacts => ({
  kind: 'trainer_session',
  providerStaffId: 'trainer-1',
  memberId: 'm1',
  status: 'confirmed',
  startsAt: START,
  ...over,
});
const meeting = (over: Partial<ApptFacts> = {}): ApptFacts =>
  session({ kind: 'consultant_meeting', providerStaffId: 'consultant-1', ...over });

const couples = (over: Partial<ApptFacts> = {}): ApptFacts => session({ kind: 'couples_session', ...over });

const EDITS = ['move', 'duration', 'cancel'] as const;
const sorted = (a: readonly string[]) => [...a].sort();

function codeOf(fn: () => void): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'NONE';
}

describe('allowedActions: trainer sessions', () => {
  it('trainer with own current trainee session: move, duration, cancel, prepared_reminder', () => {
    const a = actor('trainer', { trainsMember: true });
    expect(sorted(allowedActions(a, session(), BEFORE))).toEqual(
      sorted(['move', 'duration', 'cancel', 'prepared_reminder']),
    );
  });

  it('trainer with a retained session (no longer assigned): nothing (D171)', () => {
    const a = actor('trainer', { trainsMember: false });
    expect(allowedActions(a, session(), BEFORE)).toEqual([]);
    expect(codeOf(() => assertCan('move', a, session(), BEFORE))).toBe('FORBIDDEN');
  });

  it("another trainer's session: nothing, even for their own trainee", () => {
    const a = actor('trainer', { staffId: 'trainer-2', trainsMember: true });
    expect(allowedActions(a, session(), BEFORE)).toEqual([]);
  });

  it('manager: move, duration, cancel of any trainer session, no contact or reminder', () => {
    expect(sorted(allowedActions(actor('manager'), session(), BEFORE))).toEqual(sorted(EDITS));
  });

  it('consultant cannot edit trainer sessions', () => {
    expect(allowedActions(actor('consultant'), session(), BEFORE)).toEqual([]);
  });

  it('receptionist cannot touch trainer sessions', () => {
    expect(allowedActions(actor('receptionist'), session(), BEFORE)).toEqual([]);
    expect(codeOf(() => assertCan('cancel', actor('receptionist'), session(), BEFORE))).toBe('FORBIDDEN');
  });

  it('member: contact on their own appointment only; never an edit', () => {
    expect(allowedActions(actor('member'), session(), BEFORE)).toEqual(['contact']);
    expect(allowedActions(actor('member', { memberId: 'm2' }), session(), BEFORE)).toEqual([]);
  });
});

describe('allowedActions: consultant meetings', () => {
  it("the meeting's consultant: move, duration, cancel (D122, D168)", () => {
    expect(sorted(allowedActions(actor('consultant'), meeting(), BEFORE))).toEqual(sorted(EDITS));
  });

  it("consultant cancels own meeting but not another consultant's", () => {
    const other = actor('consultant', { staffId: 'consultant-2' });
    expect(codeOf(() => assertCan('cancel', actor('consultant'), meeting(), BEFORE))).toBe('NONE');
    expect(codeOf(() => assertCan('cancel', other, meeting(), BEFORE))).toBe('FORBIDDEN');
    expect(allowedActions(other, meeting(), BEFORE)).toEqual([]);
  });

  it('receptionist: move and cancel, but duration is only the provider and managers (D168)', () => {
    expect(sorted(allowedActions(actor('receptionist'), meeting(), BEFORE))).toEqual(sorted(['move', 'cancel']));
  });

  it('manager: move, duration, cancel', () => {
    expect(sorted(allowedActions(actor('manager'), meeting(), BEFORE))).toEqual(sorted(EDITS));
  });

  it('trainer cannot touch consultant meetings, not even for their own trainee', () => {
    expect(allowedActions(actor('trainer', { trainsMember: true }), meeting(), BEFORE)).toEqual([]);
  });

  it('member: contact on their own meeting, no prepared_reminder, no edits', () => {
    expect(allowedActions(actor('member'), meeting(), BEFORE)).toEqual(['contact']);
  });
});

describe('time and status (D141)', () => {
  it('trainer after start -> APPOINTMENT_IN_PAST', () => {
    const a = actor('trainer', { trainsMember: true });
    for (const act of EDITS) expect(codeOf(() => assertCan(act, a, session(), AFTER))).toBe('APPOINTMENT_IN_PAST');
    expect(allowedActions(a, session(), AFTER)).toEqual(['prepared_reminder']);
  });

  it('exactly at the start is already past', () => {
    const a = actor('trainer', { trainsMember: true });
    expect(codeOf(() => assertCan('cancel', a, session(), START))).toBe('APPOINTMENT_IN_PAST');
    expect(codeOf(() => assertCan('cancel', a, session(), START.subtract({ seconds: 1 })))).toBe('NONE');
  });

  it('receptionist and consultant after start -> APPOINTMENT_IN_PAST on meetings', () => {
    expect(codeOf(() => assertCan('move', actor('receptionist'), meeting(), AFTER))).toBe('APPOINTMENT_IN_PAST');
    expect(codeOf(() => assertCan('duration', actor('consultant'), meeting(), AFTER))).toBe('APPOINTMENT_IN_PAST');
  });

  it('manager after start is allowed', () => {
    for (const act of EDITS) expect(codeOf(() => assertCan(act, actor('manager'), session(), AFTER))).toBe('NONE');
    expect(sorted(allowedActions(actor('manager'), meeting(), AFTER))).toEqual(sorted(EDITS));
  });

  it('a forbidden actor stays FORBIDDEN after start', () => {
    expect(codeOf(() => assertCan('move', actor('receptionist'), session(), AFTER))).toBe('FORBIDDEN');
  });

  it('member any edit -> FORBIDDEN', () => {
    for (const act of EDITS) {
      expect(codeOf(() => assertCan(act, actor('member'), session(), BEFORE))).toBe('FORBIDDEN');
      expect(codeOf(() => assertCan(act, actor('member'), session(), AFTER))).toBe('FORBIDDEN');
    }
  });

  it('cancelled -> APPOINTMENT_CANCELLED for entitled actors, nothing allowed', () => {
    const a = actor('trainer', { trainsMember: true });
    const c = session({ status: 'cancelled' });
    expect(allowedActions(a, c, BEFORE)).toEqual([]);
    expect(allowedActions(actor('manager'), c, BEFORE)).toEqual([]);
    for (const act of EDITS) expect(codeOf(() => assertCan(act, a, c, BEFORE))).toBe('APPOINTMENT_CANCELLED');
    expect(codeOf(() => assertCan('cancel', actor('manager'), c, AFTER))).toBe('APPOINTMENT_CANCELLED');
  });

  it('cancelled is still FORBIDDEN for a non-entitled actor', () => {
    expect(codeOf(() => assertCan('cancel', actor('member'), session({ status: 'cancelled' }), BEFORE))).toBe(
      'FORBIDDEN',
    );
  });

  it('contact and prepared_reminder are not time-gated', () => {
    expect(codeOf(() => assertCan('contact', actor('member'), session(), AFTER))).toBe('NONE');
    expect(
      codeOf(() => assertCan('prepared_reminder', actor('trainer', { trainsMember: true }), session(), AFTER)),
    ).toBe('NONE');
  });

  it('prepared_reminder is only for the trainer own trainee session', () => {
    expect(codeOf(() => assertCan('prepared_reminder', actor('manager'), session(), BEFORE))).toBe('FORBIDDEN');
    expect(codeOf(() => assertCan('prepared_reminder', actor('trainer'), session(), BEFORE))).toBe('FORBIDDEN');
    expect(codeOf(() => assertCan('prepared_reminder', actor('consultant'), meeting(), BEFORE))).toBe('FORBIDDEN');
  });

  it('contact is only for the member own appointment', () => {
    expect(codeOf(() => assertCan('contact', actor('manager'), session(), BEFORE))).toBe('FORBIDDEN');
    expect(codeOf(() => assertCan('contact', actor('member', { memberId: 'm2' }), session(), BEFORE))).toBe(
      'FORBIDDEN',
    );
  });
});

describe('couples sessions follow trainer-session rules (D104, D141)', () => {
  it('trainer, manager, consultant, receptionist and member match trainer sessions', () => {
    const cases: Actor[] = [
      actor('trainer', { staffId: 'trainer-1', trainsMember: true }),
      actor('trainer', { staffId: 'trainer-1', trainsMember: false }),
      actor('trainer', { staffId: 'trainer-2', trainsMember: true }),
      actor('manager'),
      actor('consultant'),
      actor('receptionist'),
    ];
    for (const a of cases) {
      expect(allowedActions(a, couples(), BEFORE)).toEqual(allowedActions(a, session(), BEFORE));
      expect(allowedActions(a, couples(), AFTER)).toEqual(allowedActions(a, session(), AFTER));
    }
  });
  it('a member (either partner) gets contact only', () => {
    expect(allowedActions(actor('member'), couples(), BEFORE)).toEqual(['contact']);
  });
  it("the second partner is the appointment's member too: contact for either, nothing for a third member", () => {
    const sess = couples({ memberId: 'm1', partnerMemberId: 'm2' });
    expect(allowedActions(actor('member', { memberId: 'm1' }), sess, BEFORE)).toEqual(['contact']);
    expect(allowedActions(actor('member', { memberId: 'm2' }), sess, BEFORE)).toEqual(['contact']);
    expect(allowedActions(actor('member', { memberId: 'm3' }), sess, BEFORE)).toEqual([]);
    expect(() => assertCan('contact', actor('member', { memberId: 'm2' }), sess, BEFORE)).not.toThrow();
  });
  it('trainer with the session after start -> APPOINTMENT_IN_PAST', () => {
    const t = actor('trainer', { staffId: 'trainer-1', trainsMember: true });
    expect(codeOf(() => assertCan('move', t, couples(), AFTER))).toBe('APPOINTMENT_IN_PAST');
  });
});

describe('manager family (D288-D290)', () => {
  const FAMILY_AS_MANAGER = ['vice_manager', 'fitness_manager'] as const;

  it.each(FAMILY_AS_MANAGER)('%s gets the manager actions on a workout and a consultant meeting', (role) => {
    for (const appt of [session(), couples(), meeting()]) {
      expect(sorted(allowedActions(actor(role), appt, BEFORE))).toEqual(
        sorted(allowedActions(actor('manager'), appt, BEFORE)),
      );
    }
  });

  it.each(FAMILY_AS_MANAGER)('%s may still correct an appointment after it started', (role) => {
    expect(codeOf(() => assertCan('move', actor(role), session(), AFTER))).toBe('NONE');
    expect(sorted(allowedActions(actor(role), session(), AFTER))).toEqual(sorted(EDITS));
  });

  it('receptionist behaves as before: consultant meetings only, move and cancel, nothing after start', () => {
    expect(sorted(allowedActions(actor('receptionist'), meeting(), BEFORE))).toEqual(['cancel', 'move']);
    expect(allowedActions(actor('receptionist'), session(), BEFORE)).toEqual([]);
    expect(allowedActions(actor('receptionist'), meeting(), AFTER)).toEqual([]);
  });
});
