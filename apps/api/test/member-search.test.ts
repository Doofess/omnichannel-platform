import { describe, expect, it } from 'vitest';
import { localPhonePrefix } from '../src/members/search.js';

describe('localPhonePrefix', () => {
  it('turns a local number into its +972 prefix', () => {
    expect(localPhonePrefix('0509700')).toBe('+972509700');
    expect(localPhonePrefix('050')).toBe('+97250');
  });

  it('drops spaces and hyphens first', () => {
    expect(localPhonePrefix('050-970 0')).toBe('+972509700');
    expect(localPhonePrefix(' 050 - 970-0 ')).toBe('+972509700');
  });

  it('gives null for anything that is not a local-form digit string', () => {
    for (const term of ['', ' ', '-', '0', '509700', '+972509700', '972509700', 'dana', '05o9', '050+970', '0.5', '5-0']) {
      expect(localPhonePrefix(term), term).toBeNull();
    }
  });
});
