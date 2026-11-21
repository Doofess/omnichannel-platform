import { describe, expect, it } from 'vitest';
import { INVISIBLE_MARKS, searchTerm, typedPhonePrefix } from '../src/members/search.js';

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

  it('drops the trunk zero after +972, in brackets or not (#150)', () => {
    expect(typedPhonePrefix('+972 (0)50-970-0000')).toBe('+972509700000');
    expect(typedPhonePrefix('+9720509700')).toBe('+972509700');
    expect(typedPhonePrefix('+972 0')).toBe('+972');
  });

  it('reads a leading 00 as the plus, then as any number with its plus (#150)', () => {
    expect(typedPhonePrefix('00972-50-970-0000')).toBe('+972509700000');
    expect(typedPhonePrefix('00972 (0)50 970')).toBe('+97250970');
    expect(typedPhonePrefix('001 (212) 555')).toBe('+1212555');
    expect(typedPhonePrefix('009')).toBe('+9');
  });

  it('drops the rarer invisible and dash-like characters between the digits (#150)', () => {
    // a zero-width space, a word joiner, an Arabic letter mark and a zero-width no-break space
    expect(typedPhonePrefix('050\u200b970\u20600000')).toBe('+972509700000');
    expect(typedPhonePrefix('\u061c050-970-0000\ufeff')).toBe('+972509700000');
    // the Hebrew maqaf and a soft hyphen
    expect(typedPhonePrefix('050\u05be970\u00ad0000')).toBe('+972509700000');
  });

  it('gives null for anything that is not a phone in one of the two forms', () => {
    for (const term of ['', ' ', '-', '0', '+', '00', '00 ', '00+972', '509700', '972509700', 'dana', '05o9', '050+970', '+972+50', '5-0', 'dana 050', '\u200b', '\u05be']) {
      expect(typedPhonePrefix(term), term).toBeNull();
    }
  });
});

describe('searchTerm', () => {
  it('drops the invisible and direction marks from the whole term, names included (#150)', () => {
    expect(searchTerm('\u200fDana\u200e')).toBe('Dana');
    expect(searchTerm('Da\u200bna Le\u2060vi')).toBe('Dana Levi');
    expect(searchTerm('\u202bדנה\u202c \u2067לוי\u2069')).toBe('דנה לוי');
    expect(searchTerm('\u061c\ufeffDa\u00adna')).toBe('Dana');
    expect(searchTerm('\u200e\u200f')).toBe('');
    // each mark alone, so the list the route hands to SQL is the list the term is cleaned of
    expect(INVISIBLE_MARKS).toHaveLength(16);
    for (const mark of INVISIBLE_MARKS) expect(searchTerm(`Da${mark}na`), mark.codePointAt(0)!.toString(16)).toBe('Dana');
  });

  it('then drops the white space at either end, so marks and spaces only are no term (#150)', () => {
    expect(searchTerm(' dana ')).toBe('dana');
    expect(searchTerm('\u200e \u200f')).toBe('');
    expect(searchTerm('\u200fDana Levi \u200e')).toBe('Dana Levi');
  });

  it('keeps everything else as typed: inner spaces, hyphens, the maqaf, digits, % and _', () => {
    for (const term of ['Dana Levi', 'dana  levi', 'בן\u05beדוד', 'Ben-David', '050-970', '50%off', 'n_d']) {
      expect(searchTerm(term), term).toBe(term);
    }
  });
});
