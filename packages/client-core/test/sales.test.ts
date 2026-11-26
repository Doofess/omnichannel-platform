import type { MonthTotals, PriceEntry } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  dayRangeProblem, defaultDayRange, formatCoverage, formatMonth, formatNis, fromBounds, isLive, monthCoverage, newestFirst, parseNis,
  salesPowers, seesSales, sortPrices, sumMonths, toBounds,
} from '../src/sales.js';

const MANAGER = ['reports.branch_totals', 'price_list.read', 'history.read_counts', 'history.read_amounts'];
const CHAIN = [...MANAGER, 'price_list.edit'];
const RECEPTION = ['price_list.read', 'history.read_counts', 'history.read_amounts'];
const TRAINER = ['history.read_counts'];

const at = (s: string): Temporal.Instant => Temporal.Instant.from(s);

describe('salesPowers', () => {
  it('manager family: totals, prices, history, amounts, no edit', () => {
    expect(salesPowers(MANAGER)).toEqual({ seesTotals: true, seesPrices: true, editsPrices: false, seesHistory: true, seesAmounts: true });
  });
  it('chain admin edits prices', () => {
    expect(salesPowers(CHAIN).editsPrices).toBe(true);
  });
  it('edit alone shows the price list', () => {
    expect(salesPowers(['price_list.edit']).seesPrices).toBe(true);
  });
  it('receptionist: prices, history and amounts, no totals, no edit', () => {
    expect(salesPowers(RECEPTION)).toEqual({ seesTotals: false, seesPrices: true, editsPrices: false, seesHistory: true, seesAmounts: true });
  });
  it('trainer: history only', () => {
    expect(salesPowers(TRAINER)).toEqual({ seesTotals: false, seesPrices: false, editsPrices: false, seesHistory: true, seesAmounts: false });
  });
  it('no list means nothing', () => {
    const p = salesPowers(undefined);
    expect(Object.values(p).every((v) => v === false)).toBe(true);
    expect(seesSales(p)).toBe(false);
  });
  it('seesSales needs totals or prices', () => {
    expect(seesSales(salesPowers(MANAGER))).toBe(true);
    expect(seesSales(salesPowers(RECEPTION))).toBe(true);
    expect(seesSales(salesPowers(TRAINER))).toBe(false);
  });
});

describe('day range rules', () => {
  it('opens on the 1st of the month 11 months ago and today', () => {
    expect(defaultDayRange(at('2026-11-26T10:00:00Z'))).toEqual({ from: '2025-12-01', to: '2026-11-26' });
  });
  it('2026-11-30T22:30Z is already 1 December in Jerusalem', () => {
    expect(defaultDayRange(at('2026-11-30T22:30:00Z'))).toEqual({ from: '2026-01-01', to: '2026-12-01' });
  });
  it('dayRangeProblem', () => {
    expect(dayRangeProblem('2026-11-11', '2026-11-10')).toBe('order');
    expect(dayRangeProblem('2026-11-10', '2026-11-10')).toBeNull();
    expect(dayRangeProblem('2024-12-15', '2026-11-10')).toBeNull();
    expect(dayRangeProblem('2024-11-30', '2026-11-01')).toBe('tooLong');
  });
  it('fromBounds', () => {
    expect(fromBounds('2026-11-26')).toEqual({ min: '2024-12-01', max: '2026-11-26' });
  });
  it('toBounds', () => {
    expect(toBounds('2025-12-01', '2026-11-26')).toEqual({ min: '2025-12-01', max: '2026-11-26' });
    expect(toBounds('2023-01-15', '2026-11-26')).toEqual({ min: '2023-01-15', max: '2024-12-31' });
  });
  it('monthCoverage', () => {
    expect(monthCoverage('2026-11', '2025-12-01', '2026-11-26')).toEqual({ first: '2026-11-01', last: '2026-11-26' });
    expect(monthCoverage('2025-12', '2025-12-01', '2026-11-26')).toBeNull();
    expect(monthCoverage('2025-12', '2025-12-05', '2026-11-26')).toEqual({ first: '2025-12-05', last: '2025-12-31' });
    expect(monthCoverage('2026-02', '2026-02-01', '2026-02-28')).toBeNull();
    // A month the range does not touch has no days to name (as in SalesRules.kt).
    expect(monthCoverage('2026-12', '2026-10-15', '2026-11-10')).toBeNull();
    expect(monthCoverage('2026-09', '2026-10-15', '2026-11-10')).toBeNull();
  });
  it('formatCoverage', () => {
    expect(formatCoverage('2026-11-01', '2026-11-26')).toBe('1.11–26.11');
  });
});

describe('parseNis', () => {
  it('accepts commas, decimals and the shekel sign', () => {
    expect(parseNis('1,080')).toBe(108000);
    expect(parseNis('1080.5')).toBe(108050);
    expect(parseNis('₪ 200')).toBe(20000);
    expect(parseNis('1000000')).toBe(100000000);
  });
  it('refuses the rest', () => {
    for (const bad of ['0', '-5', 'abc', '1.234', '1000000.01']) expect(parseNis(bad)).toBeNull();
  });
});

describe('formatting', () => {
  it('formats NIS and months', () => {
    expect(formatNis(108000, 'en')).toContain('1,080');
    expect(formatNis(108000, 'he')).toContain('1,080');
    expect(formatNis(108050, 'en')).toBe('₪1,080.50');
    expect(formatNis(108000, 'en')).toBe('₪1,080');
    expect(formatNis(5, 'en')).toBe('₪0.05');
    expect(formatMonth('2026-11', 'en')).toBe('November 2026');
  });
});

const mt = (month: string, p: [number, number], c: [number, number], f: [number, number]): MonthTotals =>
  ({
    month,
    personal: { packages: p[0], total_minor: p[1] },
    couples: { packages: c[0], total_minor: c[1] },
    free_workouts: { personal: f[0], couples: f[1] },
  }) as MonthTotals;

describe('month lists', () => {
  it('newestFirst reverses the server order', () => {
    expect(newestFirst([mt('2026-01', [0, 0], [0, 0], [0, 0]), mt('2026-02', [0, 0], [0, 0], [0, 0])]).map((m) => m.month)).toEqual(['2026-02', '2026-01']);
  });
  it('sumMonths adds months and free is personal plus couples', () => {
    expect(sumMonths([mt('2026-01', [2, 200], [1, 100], [1, 2]), mt('2026-02', [3, 300], [4, 400], [0, 5])])).toEqual({
      personal: { packages: 5, total_minor: 500 },
      couples: { packages: 5, total_minor: 500 },
      free: 8,
    });
  });
});

const pe = (kind: string, size: number, level: number): PriceEntry => ({ price_id: `${kind}${size}${level}`, kind, size, level, price_minor: 1, version: 1 });

describe('price list', () => {
  it('sortPrices: personal first, then size, then level', () => {
    const out = sortPrices([pe('couples', 1, 1), pe('personal', 12, 2), pe('personal', 6, 3), pe('personal', 12, 1)]);
    expect(out.map((p) => `${p.kind}${p.size}/${p.level}`)).toEqual(['personal6/3', 'personal12/1', 'personal12/2', 'couples1/1']);
  });
  it('isLive finds a live triple', () => {
    const l = [pe('personal', 12, 2)];
    expect(isLive(l, 'personal', 12, 2)).toBe(true);
    expect(isLive(l, 'couples', 12, 2)).toBe(false);
    expect(isLive(l, 'personal', 12, 3)).toBe(false);
  });
});
