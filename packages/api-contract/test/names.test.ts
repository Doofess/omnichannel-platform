import { describe, expect, it } from 'vitest';
import { NAME_MAX, isEnglishName, isHebrewName, nameIn, placeName } from '../src/names.js';

describe('names (L16)', () => {
  it('caps a name at 120', () => {
    expect(NAME_MAX).toBe(120);
  });

  it('isHebrewName needs a Hebrew letter and no Latin letter', () => {
    expect(isHebrewName('דנה לוי')).toBe(true);
    expect(isHebrewName("ג'ו כהן-לוי")).toBe(true);
    expect(isHebrewName('Dana')).toBe(false);
    expect(isHebrewName('דנה Levi')).toBe(false);
    expect(isHebrewName('1234')).toBe(false);
    expect(isHebrewName('   ')).toBe(false);
  });

  it('isEnglishName needs a Latin letter and no Hebrew letter', () => {
    expect(isEnglishName('Dana Levi')).toBe(true);
    expect(isEnglishName("O'Brien-Smith")).toBe(true);
    expect(isEnglishName('דנה')).toBe(false);
    expect(isEnglishName('Dana לוי')).toBe(false);
    expect(isEnglishName('1234')).toBe(false);
  });

  it('placeName puts a name with Hebrew letters in Hebrew and the rest in English', () => {
    expect(placeName('דנה Levi')).toEqual({ name_he: 'דנה Levi', name_en: null });
    expect(placeName(' Dana Levi ')).toEqual({ name_he: null, name_en: 'Dana Levi' });
    expect(placeName('1234')).toEqual({ name_he: null, name_en: '1234' });
    expect(placeName('  ')).toEqual({ name_he: null, name_en: null });
  });

  it('nameIn falls back to the other language', () => {
    expect(nameIn('דנה לוי', 'Dana Levi', 'he')).toBe('דנה לוי');
    expect(nameIn('דנה לוי', 'Dana Levi', 'en')).toBe('Dana Levi');
    expect(nameIn('דנה לוי', null, 'en')).toBe('דנה לוי');
    expect(nameIn(null, 'Dana Levi', 'he')).toBe('Dana Levi');
    expect(nameIn('', undefined, 'he')).toBe('');
  });
});
