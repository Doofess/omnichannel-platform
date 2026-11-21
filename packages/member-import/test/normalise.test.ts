import { describe, expect, it } from 'vitest';
import type { CellRead } from '../src/cells.js';
import { readCell } from '../src/cells.js';
import {
  activity,
  birthDate,
  clientId,
  email,
  fullName,
  gender,
  localDate,
  packageKind,
  personNames,
  phone,
  shekelsToAgorot,
  wholeNumber,
  type Norm,
} from '../src/normalise.js';

const t = (text: string): CellRead => ({ kind: 'text', text });
const n = (value: number): CellRead => ({ kind: 'number', value });
const d = (date: Date): CellRead => ({ kind: 'date', date });
const blank: CellRead = { kind: 'blank' };
const ok = <T>(value: T): Norm<T> => ({ ok: true, value });
const bad = (code: 'missing' | 'malformed' | 'invalid'): Norm<never> => ({ ok: false, code });

describe('readCell', () => {
  it('reads_each_cell_value_shape', () => {
    expect(readCell(null)).toEqual(blank);
    expect(readCell(undefined)).toEqual(blank);
    expect(readCell('  ‏א  ב ')).toEqual(t('א ב'));
    expect(readCell('‎  ')).toEqual(blank);
    expect(readCell(7)).toEqual(n(7));
    expect(readCell({ richText: [{ text: 'א' }, { text: 'ב' }] })).toEqual(t('אב'));
    expect(readCell({ formula: 'A1', result: 5 })).toEqual(n(5));
    expect(readCell({ sharedFormula: 'A1', result: 'x' })).toEqual(t('x'));
    expect(readCell({ formula: 'A1' })).toEqual(blank);
    expect(readCell({ text: 'x', hyperlink: 'mailto:x' })).toEqual(t('x'));
    expect(readCell({ error: '#N/A' })).toEqual({ kind: 'error' });
    expect(readCell({ formula: 'A1', result: { error: '#DIV/0!' } })).toEqual({ kind: 'error' });
  });
});

describe('clientId', () => {
  it.each([
    [t('01234'), ok('01234')],
    [t('1234'), ok('1234')],
    [t('‎01234'), ok('01234')],
    [t('123'), bad('invalid')],
    [t('123456'), bad('invalid')],
    [t('A1234'), bad('invalid')],
    [n(1234), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(clientId(cell)).toEqual(expected));
});

describe('phone', () => {
  it.each([
    [t('0500001234'), ok('+972500001234')],
    [t('050-000-1234'), ok('+972500001234')],
    [t('050 000 1234'), ok('+972500001234')],
    [t('+972500001234'), ok('+972500001234')],
    [t('+972-50-000-1234'), ok('+972500001234')],
    [t('972500001234'), ok('+972500001234')],
    [n(500001234), ok('+972500001234')],
    [t('500001234'), bad('invalid')],
    [t('031234567'), bad('invalid')],
    [t('+14155550100'), bad('invalid')],
    [t('05000012345'), bad('invalid')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(phone(cell)).toEqual(expected));
});

describe('localDate', () => {
  it.each([
    [d(new Date(Date.UTC(2026, 1, 28))), ok('2026-02-28')],
    [d(new Date(Date.UTC(2026, 1, 28, 22, 30))), ok('2026-02-28')],
    [t('28/02/2026'), ok('2026-02-28')],
    [t('1/2/2026'), ok('2026-02-01')],
    [t('2026-02-28'), ok('2026-02-28')],
    [t('31/02/2026'), bad('invalid')],
    [t('2026-13-01'), bad('invalid')],
    [t('02/28/2026'), bad('invalid')],
    [t('28.02.2026'), bad('malformed')],
    [n(46081), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(localDate(cell)).toEqual(expected));
});

describe('gender', () => {
  it.each([
    [t('זכר'), ok('male')],
    [t('נקבה'), ok('female')],
    [t('אחר'), ok('other')],
    [t('לא לציין'), ok('prefer_not_to_say')],
    [t('לא  לציין'), ok('prefer_not_to_say')],
    [t('male'), ok('male')],
    [t('female'), ok('female')],
    [t('other'), ok('other')],
    [t('prefer_not_to_say'), ok('prefer_not_to_say')],
    [t('  Female '), ok('female')],
    [t('MALE'), ok('male')],
    [t('robot'), bad('invalid')],
    [t('constructor'), bad('invalid')],
    [t('toString'), bad('invalid')],
    [t('__proto__'), bad('invalid')],
    [t('לא'), bad('invalid')],
    [n(1), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(gender(cell)).toEqual(expected));

  it('נקבה normalises to female', () => {
    expect(gender(t('נקבה'))).toEqual(ok('female'));
  });
});

describe('birthDate', () => {
  const today = '2026-11-21';
  it.each([
    [t('15/05/1990'), ok('1990-05-15')],
    [t('1990-05-15'), ok('1990-05-15')],
    [d(new Date(Date.UTC(1990, 4, 15))), ok('1990-05-15')],
    [t('21/11/2026'), ok('2026-11-21')],
    [t('22/11/2026'), bad('invalid')],
    [t('2030-01-01'), bad('invalid')],
    [t('31/12/1899'), bad('invalid')],
    [t('01/01/1900'), ok('1900-01-01')],
    [t('30/02/1990'), bad('invalid')],
    [t('15.05.1990'), bad('malformed')],
    [n(32000), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(birthDate(cell, today)).toEqual(expected));
});

describe('email', () => {
  it.each([
    [t('dana@example.com'), ok('dana@example.com')],
    [t('  dana@example.com '), ok('dana@example.com')],
    [t('x@'), bad('malformed')],
    [t('x@y'), bad('malformed')],
    [t('a b@c.de'), bad('malformed')],
    [n(5), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(email(cell)).toEqual(expected));
});

describe('activity', () => {
  it.each([
    [t('פעיל'), ok(true)],
    [t('לא פעיל'), ok(false)],
    [t('active'), ok(true)],
    [t('Active'), ok(true)],
    [t('inactive'), ok(false)],
    [t('כן'), bad('invalid')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(activity(cell)).toEqual(expected));
});

describe('packageKind', () => {
  it.each([
    [t('אישי'), ok('personal')],
    [t('זוגי'), ok('couples')],
    [t('ייעוץ'), ok('counselling')],
    [t('personal'), bad('invalid')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(packageKind(cell)).toEqual(expected));
});

describe('wholeNumber', () => {
  it.each([
    [n(12), ok(12)],
    [t('12'), ok(12)],
    [n(0), ok(0)],
    [n(12.5), bad('invalid')],
    [n(-1), bad('invalid')],
    [t('שתים עשרה'), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(wholeNumber(cell)).toEqual(expected));
});

describe('shekelsToAgorot', () => {
  it.each([
    [n(120), ok(12000)],
    [n(120.5), ok(12050)],
    [n(0.29), ok(29)],
    [n(1.15), ok(115)],
    [t('120.50'), ok(12050)],
    [t('120.5'), ok(12050)],
    [t('120.555'), bad('invalid')],
    [n(120.555), bad('invalid')],
    [t('-5'), bad('invalid')],
    [t('abc'), bad('malformed')],
    [blank, bad('missing')],
  ])('%j', (cell, expected) => expect(shekelsToAgorot(cell)).toEqual(expected));
});

describe('fullName', () => {
  it('collapses_whitespace', () => expect(fullName(t('  מנוי   בדיקה '))).toEqual(ok('מנוי בדיקה')));
  it('refuses_more_than_120_characters', () => {
    expect(fullName(t('א'.repeat(120)))).toEqual(ok('א'.repeat(120)));
    expect(fullName(t('א'.repeat(121)))).toEqual(bad('invalid'));
  });
  it('is_missing_when_blank', () => {
    expect(fullName(blank)).toEqual(bad('missing'));
    expect(fullName(t('   '))).toEqual(bad('missing'));
  });
});

describe('personNames', () => {
  const cells = (h: string | undefined, e: string | undefined) => ({
    name_he: h === undefined ? blank : t(h),
    name_en: e === undefined ? blank : t(e),
  });
  const names = (name_he: string | null, name_en: string | null) => ok({ name_he, name_en });
  const codes = (...c: ('missing' | 'malformed' | 'invalid')[]) => ({ ok: false, codes: c });

  it('v1_places_the_one_name_by_its_letters', () => {
    expect(personNames({ full_name: t('דנה לוי') }, 1)).toEqual(names('דנה לוי', null));
    expect(personNames({ full_name: t('Dana Levi') }, 1)).toEqual(names(null, 'Dana Levi'));
    expect(personNames({ full_name: t('Moshe כהן') }, 1)).toEqual(names('Moshe כהן', null));
    expect(personNames({ full_name: t('  דנה   לוי ') }, 1)).toEqual(names('דנה לוי', null));
  });

  it('v1_keeps_the_old_full_name_checks', () => {
    expect(personNames({ full_name: blank }, 1)).toEqual(codes('missing'));
    expect(personNames({}, 1)).toEqual(codes('missing'));
    expect(personNames({ full_name: t('א'.repeat(121)) }, 1)).toEqual(codes('invalid'));
    expect(personNames({ full_name: n(5) }, 1)).toEqual(codes('malformed'));
    expect(personNames({ full_name: t('א'.repeat(120)) }, 1)).toEqual(names('א'.repeat(120), null));
  });

  it('v1_ignores_the_v2_columns_and_v2_ignores_full_name', () => {
    expect(personNames({ full_name: t('דנה'), name_en: t('Dana') }, 1)).toEqual(names('דנה', null));
    expect(personNames({ full_name: t('דנה'), name_he: blank, name_en: blank }, 2)).toEqual(codes('missing'));
  });

  it('v2_takes_each_name_in_its_own_field', () => {
    expect(personNames(cells('דנה לוי', undefined), 2)).toEqual(names('דנה לוי', null));
    expect(personNames(cells(undefined, 'Dana Levi'), 2)).toEqual(names(null, 'Dana Levi'));
    expect(personNames(cells('דנה לוי', 'Dana Levi'), 2)).toEqual(names('דנה לוי', 'Dana Levi'));
    expect(personNames(cells('ג׳ו כהן', "O'Brien-Smith"), 2)).toEqual(names('ג׳ו כהן', "O'Brien-Smith"));
  });

  it('v2_trims_and_treats_blank_text_as_empty', () => {
    expect(personNames(cells('  דנה  ', undefined), 2)).toEqual(names('דנה', null));
    expect(personNames(cells('   ', 'Dana'), 2)).toEqual(names(null, 'Dana'));
    expect(personNames(cells(undefined, undefined), 2)).toEqual(codes('missing'));
    expect(personNames(cells('  ', ' '), 2)).toEqual(codes('missing'));
    expect(personNames({}, 2)).toEqual(codes('missing'));
  });

  it('v2_refuses_the_wrong_script_in_a_field', () => {
    expect(personNames(cells('Dana', undefined), 2)).toEqual(codes('invalid'));
    expect(personNames(cells('דנה Levi', undefined), 2)).toEqual(codes('invalid'));
    expect(personNames(cells(undefined, 'דנה'), 2)).toEqual(codes('invalid'));
    expect(personNames(cells('1234', undefined), 2)).toEqual(codes('invalid'));
    expect(personNames(cells(undefined, 'دانا'), 2)).toEqual(codes('invalid'));
    expect(personNames(cells('דנה', 'דנה'), 2)).toEqual(codes('invalid'));
  });

  it('v3_reads_the_two_name_columns_as_v2_does', () => {
    expect(personNames(cells('דנה לוי', 'Dana Levi'), 3)).toEqual(names('דנה לוי', 'Dana Levi'));
    expect(personNames(cells(undefined, undefined), 3)).toEqual(codes('missing'));
    expect(personNames(cells('Dana', undefined), 3)).toEqual(codes('invalid'));
  });

  it('v2_refuses_a_name_over_120_characters_and_cells_that_are_not_text', () => {
    expect(personNames(cells(undefined, 'a'.repeat(120)), 2)).toEqual(names(null, 'a'.repeat(120)));
    expect(personNames(cells(undefined, 'a'.repeat(121)), 2)).toEqual(codes('invalid'));
    expect(personNames({ name_he: n(5), name_en: blank }, 2)).toEqual(codes('malformed'));
    expect(personNames({ name_he: n(5), name_en: t('דנה') }, 2)).toEqual(codes('malformed', 'invalid'));
  });
});
