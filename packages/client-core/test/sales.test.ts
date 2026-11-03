import type { MonthTotals, PriceEntry } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  addMonths, currentMonth, defaultRange, formatMonth, formatNis, isLive, monthCount, newestFirst, parseNis, rangeProblem,
  salesPowers, seesSales, sortPrices, sumMonths,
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

describe('month arithmetic', () => {
  it('opening range at 2026-01-15 is 2025-02 to 2026-01', () => {
    expect(defaultRange(at('2026-01-15T10:00:00Z'))).toEqual({ from: '2025-02', to: '2026-01' });
  });
  it('2026-11-30T22:30Z is already December in Jerusalem', () => {
    expect(currentMonth(at('2026-11-30T22:30:00Z'))).toBe('2026-12');
  });
  it('stepping back from January gives the previous December', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });
  it('monthCount is inclusive', () => {
    expect(monthCount('2026-05', '2026-05')).toBe(1);
    expect(monthCount('2025-01', '2026-12')).toBe(24);
  });
  it('rangeProblem', () => {
    expect(rangeProblem('2024-11', '2026-11')).toBe('tooLong');
    expect(rangeProblem('2025-01', '2026-12')).toBeNull();
    expect(rangeProblem('2026-05', '2026-04')).toBe('order');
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
