import { describe, expect, it } from 'vitest';
import { COLOUR_KEYS, defaultColourKey, resolveColour } from '../src/index.js';

describe('appointment colours', () => {
  it('keeps the palette in the fixed order', () => {
    expect(COLOUR_KEYS).toEqual(['blue', 'teal', 'violet', 'orange', 'berry', 'graphite']);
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
});
