import { describe, expect, it } from 'vitest';
import { COLOUR_KEYS, defaultColourKey, resolveColour, traineeColour } from '../src/index.js';

describe('appointment colours', () => {
  it('palette has eleven keys in picker order and keeps the first six names', () => {
    expect(COLOUR_KEYS).toEqual([
      'blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet', 'graphite',
    ]);
    for (const key of ['blue', 'teal', 'violet', 'orange', 'berry', 'graphite']) expect(COLOUR_KEYS).toContain(key);
  });

  it('defaults by kind', () => {
    expect(defaultColourKey('trainer_session')).toBe('blue');
    expect(defaultColourKey('couples_session')).toBe('teal');
    expect(defaultColourKey('consultant_meeting')).toBe('berry');
    expect(defaultColourKey('x')).toBe('graphite');
  });

  it('resolves appointment override, then type override, then default', () => {
    const kind = 'trainer_session';
    expect(resolveColour({ appointmentKey: 'orange', typeKey: 'violet', kind })).toEqual({ key: 'orange', source: 'appointment' });
    expect(resolveColour({ appointmentKey: null, typeKey: 'violet', kind })).toEqual({ key: 'violet', source: 'type' });
    expect(resolveColour({ appointmentKey: null, typeKey: null, kind })).toEqual({ key: 'blue', source: 'default' });
  });

  it('appointment beats trainee beats type beats default', () => {
    const kind = 'trainer_session';
    const trainee = { key: 'green', source: 'trainee' } as const;
    expect(resolveColour({ appointmentKey: 'pink', trainee, typeKey: 'navy', kind })).toEqual({ key: 'pink', source: 'appointment' });
    expect(resolveColour({ appointmentKey: null, trainee, typeKey: 'navy', kind })).toEqual({ key: 'green', source: 'trainee' });
    expect(resolveColour({ appointmentKey: null, trainee: null, typeKey: 'navy', kind })).toEqual({ key: 'navy', source: 'type' });
    expect(resolveColour({ appointmentKey: null, trainee: null, typeKey: null, kind })).toEqual({ key: 'blue', source: 'default' });
  });

  it('the couple layer reports source couple', () => {
    const kind = 'couples_session';
    const trainee = { key: 'petrol', source: 'couple' } as const;
    expect(resolveColour({ appointmentKey: null, trainee, typeKey: 'navy', kind })).toEqual({ key: 'petrol', source: 'couple' });
    expect(resolveColour({ appointmentKey: 'pink', trainee, typeKey: 'navy', kind })).toEqual({ key: 'pink', source: 'appointment' });
  });

  it('omitted trainee keeps the old order', () => {
    expect(resolveColour({ appointmentKey: null, typeKey: 'navy', kind: 'trainer_session' })).toEqual({ key: 'navy', source: 'type' });
    expect(resolveColour({ appointmentKey: null, typeKey: null, kind: 'couples_session' })).toEqual({ key: 'teal', source: 'default' });
  });
});

describe('trainee and couple colours (D469)', () => {
  it('trainee colour only on sessions the viewer gives', () => {
    const keys = { memberKey: 'green', coupleKey: 'petrol' } as const;
    expect(traineeColour({ kind: 'trainer_session', viewerGivesIt: false, ...keys })).toBeNull();
    expect(traineeColour({ kind: 'couples_session', viewerGivesIt: false, ...keys })).toBeNull();
  });

  it('consultant meetings and tours take no trainee colour', () => {
    const keys = { viewerGivesIt: true, memberKey: 'green', coupleKey: 'petrol' } as const;
    expect(traineeColour({ kind: 'consultant_meeting', ...keys })).toBeNull();
    expect(traineeColour({ kind: 'tour', ...keys })).toBeNull();
    expect(traineeColour({ kind: 'x', ...keys })).toBeNull();
  });

  it('personal session takes the member key and ignores the couple key', () => {
    expect(traineeColour({ kind: 'trainer_session', viewerGivesIt: true, memberKey: 'green', coupleKey: 'petrol' }))
      .toEqual({ key: 'green', source: 'trainee' });
    expect(traineeColour({ kind: 'trainer_session', viewerGivesIt: true, memberKey: null, coupleKey: 'petrol' })).toBeNull();
  });

  it("couples session takes the couple key, never a partner's trainee key", () => {
    expect(traineeColour({ kind: 'couples_session', viewerGivesIt: true, memberKey: 'green', coupleKey: 'petrol' }))
      .toEqual({ key: 'petrol', source: 'couple' });
    expect(traineeColour({ kind: 'couples_session', viewerGivesIt: true, memberKey: 'green', coupleKey: null })).toBeNull();
  });
});
