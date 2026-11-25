import { t, type Lang } from '@omni/strings';
import { describe, expect, it } from 'vitest';
import { tenureText } from '../../../src/renderer/staff/tenure';

const say = (lang: Lang) => (key: Parameters<typeof t>[0], args?: Record<string, string | number>) => t(key, { lang, form: 'slash' }, args);

describe('tenureText (S05, D511)', () => {
  const en = say('en');
  it.each([
    [{ years: 0, months: 0 }, 'Tenure: less than a month'],
    [{ years: 0, months: 1 }, 'Tenure: 1 month'],
    [{ years: 0, months: 2 }, 'Tenure: 2 months'],
    [{ years: 0, months: 5 }, 'Tenure: 5 months'],
    [{ years: 1, months: 0 }, 'Tenure: 1 year'],
    [{ years: 2, months: 0 }, 'Tenure: 2 years'],
    [{ years: 3, months: 0 }, 'Tenure: 3 years'],
    [{ years: 1, months: 1 }, 'Tenure: 1 year, 1 month'],
    [{ years: 2, months: 5 }, 'Tenure: 2 years, 5 months'],
    [{ years: 11, months: 5 }, 'Tenure: 11 years, 5 months'],
  ])('%j reads %s', (parts, text) => {
    expect(tenureText(parts, en)).toBe(text);
  });

  it('is null without a tenure', () => {
    expect(tenureText(null, en)).toBeNull();
  });

  it('Hebrew joins with ו before one or two months and ו- before three or more', () => {
    const he = say('he');
    expect(tenureText({ years: 1, months: 2 }, he)).toBe('ותק: שנה וחודשיים');
    expect(tenureText({ years: 2, months: 5 }, he)).toBe('ותק: שנתיים ו-5 חודשים');
    expect(tenureText({ years: 1, months: 3 }, he)).toBe('ותק: שנה ו-3 חודשים');
    expect(tenureText({ years: 4, months: 1 }, he)).toBe('ותק: 4 שנים וחודש');
  });
});
