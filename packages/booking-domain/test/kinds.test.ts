import { describe, it, expect } from 'vitest';
import { packageKindFor, isFundedKind, isWorkoutKind } from '../src/index.js';

describe('appointment kinds and package kinds', () => {
  it('packageKindFor maps all three kinds', () => {
    expect(packageKindFor('trainer_session')).toBe('personal');
    expect(packageKindFor('couples_session')).toBe('couples');
    expect(packageKindFor('consultant_meeting')).toBe('counselling');
  });
  it('isFundedKind is true for all three kinds', () => {
    expect(isFundedKind('trainer_session')).toBe(true);
    expect(isFundedKind('couples_session')).toBe(true);
    expect(isFundedKind('consultant_meeting')).toBe(true);
  });
  it('isWorkoutKind stays false for consultant meetings', () => {
    expect(isWorkoutKind('consultant_meeting')).toBe(false);
    expect(isWorkoutKind('trainer_session')).toBe(true);
    expect(isWorkoutKind('couples_session')).toBe(true);
  });
});
