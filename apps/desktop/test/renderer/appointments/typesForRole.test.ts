import type { AppointmentType } from '@omni/api-contract';
import { describe, expect, it } from 'vitest';
import { typesForRole } from '../../../src/renderer/appointments/BookDialog';
import { powersOf } from '../powers';

const type = (id: string, kind: string): AppointmentType => ({ id, kind, enabled: true }) as unknown as AppointmentType;
const TYPES = [type('T1', 'trainer_session'), type('T2', 'couples_session'), type('T3', 'consultant_meeting')];
const kinds = (role: Parameters<typeof typesForRole>[1]) => typesForRole(TYPES, role, powersOf(role)).map((t) => t.kind);

describe('typesForRole (D335)', () => {
  it('a trainer is offered workouts only, a consultant everything (relational, by role)', () => {
    expect(kinds('trainer')).toEqual(['trainer_session', 'couples_session']);
    expect(kinds('consultant')).toEqual(['trainer_session', 'couples_session', 'consultant_meeting']);
  });
  it('a receptionist is offered consultant meetings only', () => {
    expect(kinds('receptionist')).toEqual(['consultant_meeting']);
  });
  it('the manager family is offered all three kinds, an area manager included', () => {
    for (const r of ['manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const)
      expect(kinds(r), r).toEqual(['trainer_session', 'couples_session', 'consultant_meeting']);
  });
  it('without role_permissions nothing is offered to a role that is not a trainer or consultant', () => {
    expect(typesForRole(TYPES, 'manager', powersOf(null))).toEqual([]);
  });
});
