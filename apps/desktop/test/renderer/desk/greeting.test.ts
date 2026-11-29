import { describe, expect, it } from 'vitest';
import { GREETING_ICON, greetingKey, greetingName, msToNextGreeting } from '../../../src/renderer/desk/greeting';

const at = (iso: string) => new Date(iso);
const H = 3_600_000;

describe('greetingKey (hours read in Asia/Jerusalem)', () => {
  it.each([
    ['2026-12-01T02:59:00Z', 'greeting.night'], // 04:59
    ['2026-12-01T03:00:00Z', 'greeting.morning'], // 05:00
    ['2026-12-01T09:59:00Z', 'greeting.morning'], // 11:59
    ['2026-12-01T10:00:00Z', 'greeting.afternoon'], // 12:00
    ['2026-12-01T14:59:00Z', 'greeting.afternoon'], // 16:59
    ['2026-12-01T15:00:00Z', 'greeting.evening'], // 17:00
    ['2026-12-01T19:59:00Z', 'greeting.evening'], // 21:59
    ['2026-12-01T20:00:00Z', 'greeting.night'], // 22:00
    ['2026-11-30T22:00:00Z', 'greeting.night'], // 00:00
    ['2026-07-01T09:00:00Z', 'greeting.afternoon'], // summer 12:00
    ['2026-07-01T08:59:00Z', 'greeting.morning'], // summer 11:59
    ['2026-07-01T19:00:00Z', 'greeting.night'], // summer 22:00
  ] as const)('%s is %s', (iso, key) => {
    expect(greetingKey(at(iso))).toBe(key);
  });
});

describe('GREETING_ICON', () => {
  it('is sunrise, sun, moon behind a cloud and moon', () => {
    expect(GREETING_ICON).toEqual({
      'greeting.morning': 'sun-horizon',
      'greeting.afternoon': 'sun',
      'greeting.evening': 'cloud-moon',
      'greeting.night': 'moon-stars',
    });
  });
});

describe('msToNextGreeting', () => {
  it('from 11:59:00.000 is one minute', () => expect(msToNextGreeting(at('2026-12-01T09:59:00.000Z'))).toBe(60_000));
  it('from 12:00:00.000 is five hours', () => expect(msToNextGreeting(at('2026-12-01T10:00:00.000Z'))).toBe(5 * H));
  it('from 23:30 is five and a half hours', () => expect(msToNextGreeting(at('2026-12-01T21:30:00.000Z'))).toBe(5.5 * H));
  it('from 03:00 is two hours', () => expect(msToNextGreeting(at('2026-12-01T01:00:00.000Z'))).toBe(2 * H));
  it('is strictly positive at a boundary', () => expect(msToNextGreeting(at('2026-07-01T02:00:00.000Z'))).toBe(7 * H));
});

describe('greetingName (Q1, D542)', () => {
  it('greetingName is the staff first name or null', () => {
    expect(greetingName({ staff_first_name: 'אנה מריה' })).toBe('אנה מריה');
    expect(greetingName({ staff_first_name: '  Dana ' })).toBe('Dana');
    expect(greetingName({})).toBeNull();
    expect(greetingName({ staff_first_name: '   ' })).toBeNull();
    expect(greetingName(undefined)).toBeNull();
  });
});
