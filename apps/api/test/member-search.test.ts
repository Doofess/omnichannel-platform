import { describe, expect, it } from 'vitest';
import { typedPhonePrefix } from '../src/members/search.js';

describe('typedPhonePrefix', () => {
  it('turns a local number into its +972 prefix', () => {
    expect(typedPhonePrefix('0509700')).toBe('+972509700');
    expect(typedPhonePrefix('050')).toBe('+97250');
  });

  it('drops spaces and hyphens first', () => {
    expect(typedPhonePrefix('050-970 0')).toBe('+972509700');
    expect(typedPhonePrefix(' 050 - 970-0 ')).toBe('+972509700');
  });

  it('drops what a pasted number brings: dots, brackets, other spaces and dashes, direction marks', () => {
    expect(typedPhonePrefix('(050) 970-0000')).toBe('+972509700000');
    expect(typedPhonePrefix('050.970.0000')).toBe('+972509700000');
    // a no-break space and a narrow no-break space
    expect(typedPhonePrefix('050\u00a0970\u202f0000')).toBe('+972509700000');
    // a non-breaking hyphen, an en dash and a minus sign
    expect(typedPhonePrefix('050\u2011970\u20130000\u2212')).toBe('+972509700000');
    // the marks WhatsApp and contact apps put around a copied number
    expect(typedPhonePrefix('\u202a050-970-0000\u202c')).toBe('+972509700000');
    expect(typedPhonePrefix('\u200e\u2066050 970 0000\u2069\u200f')).toBe('+972509700000');
  });

  it('keeps a number typed with its plus, without the separators', () => {
    expect(typedPhonePrefix('+972 50-970-0000')).toBe('+972509700000');
    expect(typedPhonePrefix('\u202a+972 50-970-0000\u202c')).toBe('+972509700000');
    expect(typedPhonePrefix('+972509700')).toBe('+972509700');
    expect(typedPhonePrefix('+1 (212) 555')).toBe('+1212555');
  });

  it('gives null for anything that is not a phone in one of the two forms', () => {
    for (const term of ['', ' ', '-', '0', '+', '509700', '972509700', 'dana', '05o9', '050+970', '+972+50', '5-0', 'dana 050']) {
      expect(typedPhonePrefix(term), term).toBeNull();
    }
  });
});
