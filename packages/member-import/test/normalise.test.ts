import { describe, expect, it } from 'vitest';
import type { CellRead } from '../src/cells.js';
import { readCell } from '../src/cells.js';
import {
  activity,
  clientId,
  fullName,
  localDate,
  packageKind,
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
