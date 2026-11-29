import { describe, expect, it } from 'vitest';
import type { CellRead } from '../src/cells.js';
import { readCell } from '../src/cells.js';
import {
  activity,
  birthDate,
  clientId,
  email,
  gender,
  localDate,
  packageKind,
  personNameParts,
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

describe('personNameParts (template v4, D544)', () => {
  type Cell = string | CellRead | undefined;
  const c = (v: Cell): CellRead => (v === undefined ? blank : typeof v === 'string' ? t(v) : v);
  const cells = (fh: Cell, lh: Cell, fe: Cell, le: Cell) => ({
    first_name_he: c(fh),
    last_name_he: c(lh),
    first_name_en: c(fe),
    last_name_en: c(le),
  });
  const parts = (fh: string | null, lh: string | null, fe: string | null, le: string | null) =>
    ok({ first_name_he: fh, last_name_he: lh, first_name_en: fe, last_name_en: le });
  const codes = (...x: ('missing' | 'malformed' | 'invalid')[]) => ({ ok: false, codes: x });

  it('v4_two_complete_languages', () => {
    expect(personNameParts(cells('דנה', 'לוי', 'Dana', 'Levi'))).toEqual(parts('דנה', 'לוי', 'Dana', 'Levi'));
    // a two-word first name and a compound last name stay whole in their cells
    expect(personNameParts(cells('אנה מריה', 'כהן', undefined, undefined))).toEqual(parts('אנה מריה', 'כהן', null, null));
    expect(personNameParts(cells(undefined, undefined, 'Joe', "O'Brien-Smith"))).toEqual(parts(null, null, 'Joe', "O'Brien-Smith"));
    expect(personNameParts(cells('  דנה ', ' בן דוד ', '   ', undefined))).toEqual(parts('דנה', 'בן דוד', null, null));
  });

  it('v4_one_part_is_missing', () => {
    // a language with any part needs both (D542)
    expect(personNameParts(cells('דנה', undefined, undefined, undefined))).toEqual(codes('missing'));
    expect(personNameParts(cells(undefined, 'לוי', 'Dana', 'Levi'))).toEqual(codes('missing'));
    expect(personNameParts(cells('דנה', 'לוי', undefined, 'Levi'))).toEqual(codes('missing'));
    // no language at all is missing too, and old full-name cells are not read
    expect(personNameParts(cells(undefined, undefined, undefined, undefined))).toEqual(codes('missing'));
    expect(personNameParts({ name_he: t('דנה לוי'), full_name: t('דנה לוי') })).toEqual(codes('missing'));
    expect(personNameParts({})).toEqual(codes('missing'));
  });

  it('v4_latin_in_hebrew_last_name_is_invalid', () => {
    expect(personNameParts(cells('דנה', 'Levi', undefined, undefined))).toEqual(codes('invalid'));
    expect(personNameParts(cells(undefined, undefined, 'Dana', 'לוי'))).toEqual(codes('invalid'));
    expect(personNameParts(cells('1234', 'לוי', undefined, undefined))).toEqual(codes('invalid'));
    expect(personNameParts(cells(undefined, undefined, 'دانا', 'Levi'))).toEqual(codes('invalid'));
    // a missing part and a wrong script are both reported, once each
    expect(personNameParts(cells('Dana', undefined, 'Dana', 'Levi'))).toEqual(codes('invalid', 'missing'));
  });

  it('v4_part_over_50_is_invalid', () => {
    expect(personNameParts(cells(undefined, undefined, 'a'.repeat(50), 'b'.repeat(50)))).toEqual(
      parts(null, null, 'a'.repeat(50), 'b'.repeat(50)),
    );
    expect(personNameParts(cells(undefined, undefined, 'a'.repeat(51), 'Levi'))).toEqual(codes('invalid'));
    expect(personNameParts(cells('דנה', 'ל'.repeat(51), undefined, undefined))).toEqual(codes('invalid'));
  });

  it('v4_a_cell_that_is_not_text_is_malformed', () => {
    expect(personNameParts(cells(n(5), 'לוי', undefined, undefined))).toEqual(codes('malformed'));
    expect(personNameParts(cells(n(5), undefined, 'Dana', 'Levi'))).toEqual(codes('malformed'));
    expect(personNameParts(cells({ kind: 'error' }, undefined, 'Dana', 'לוי'))).toEqual(codes('malformed', 'invalid'));
  });
});
