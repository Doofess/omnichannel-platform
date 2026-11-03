import type { MonthKindTotals, MonthTotals, PriceEntry } from '@omni/api-contract';
import type { Temporal } from 'temporal-polyfill';

// Who may see the Sales section, the month arithmetic of the monthly totals, and the money and price list helpers
// (plan 35). Every gate is a pure function of the acting role's permission list from /me; never a role literal.
// Android ports these case for case in sales/SalesRules.kt.

const TZ = 'Asia/Jerusalem';
const MAX_MONTHS = 24;
const MAX_MINOR = 100_000_000;

export type SalesPowers = {
  seesTotals: boolean;
  seesPrices: boolean;
  editsPrices: boolean;
  seesHistory: boolean;
  seesAmounts: boolean;
};

export function salesPowers(permissions: readonly string[] | undefined): SalesPowers {
  const has = (p: string): boolean => permissions?.includes(p) ?? false;
  return {
    seesTotals: has('reports.branch_totals'),
    seesPrices: has('price_list.read') || has('price_list.edit'),
    editsPrices: has('price_list.edit'),
    seesHistory: has('history.read_counts'),
    seesAmounts: has('history.read_amounts'),
  };
}

/** Whether the acting role has a Sales section at all. */
export function seesSales(p: SalesPowers): boolean {
  return p.seesTotals || p.seesPrices;
}

// ---- months (YYYY-MM) ----

/** The Asia/Jerusalem calendar month of an instant. */
export function currentMonth(now: Temporal.Instant): string {
  const d = now.toZonedDateTimeISO(TZ);
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}`;
}

function index(ym: string): number {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return y * 12 + (m - 1);
}

function fromIndex(i: number): string {
  const y = Math.floor(i / 12);
  return `${String(y).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
}

export function addMonths(ym: string, n: number): string {
  return fromIndex(index(ym) + n);
}

/** Months from `from` to `to`, both included. */
export function monthCount(from: string, to: string): number {
  return index(to) - index(from) + 1;
}

/** The opening range: the current month and the 11 before it. */
export function defaultRange(now: Temporal.Instant): { from: string; to: string } {
  const to = currentMonth(now);
  return { from: addMonths(to, -11), to };
}

export function rangeProblem(from: string, to: string): 'order' | 'tooLong' | null {
  const n = monthCount(from, to);
  if (n < 1) return 'order';
  if (n > MAX_MONTHS) return 'tooLong';
  return null;
}

/** The server sends months oldest first; the screens show the newest first. */
export function newestFirst(months: MonthTotals[]): MonthTotals[] {
  return [...months].reverse();
}

export function sumMonths(months: MonthTotals[]): { personal: MonthKindTotals; couples: MonthKindTotals; free: number } {
  const personal: MonthKindTotals = { packages: 0, total_minor: 0 };
  const couples: MonthKindTotals = { packages: 0, total_minor: 0 };
  let free = 0;
  for (const m of months) {
    personal.packages += m.personal.packages;
    personal.total_minor += m.personal.total_minor;
    couples.packages += m.couples.packages;
    couples.total_minor += m.couples.total_minor;
    free += m.free_workouts.personal + m.free_workouts.couples;
  }
  return { personal, couples, free };
}

// ---- money (integer agorot) ----

export function formatNis(minor: number, lang: 'he' | 'en'): string {
  return new Intl.NumberFormat(lang === 'he' ? 'he-IL' : 'en-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/**
 * Typed NIS to integer agorot: digits with optional thousands commas, up to 2 decimals, an optional shekel sign.
 * Refuses zero, anything above 1,000,000 NIS and anything else. Parses the decimal string; never multiplies a float.
 */
export function parseNis(text: string): number | null {
  const t = text.replace(/₪/g, '').replace(/\s+/g, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const whole = Number((m[1] as string).replace(/,/g, ''));
  const frac = Number(((m[2] ?? '') + '00').slice(0, 2));
  const minor = whole * 100 + frac;
  if (!Number.isSafeInteger(minor) || minor < 1 || minor > MAX_MINOR) return null;
  return minor;
}

/** Month name and year, from `YYYY-MM`. */
export function formatMonth(ym: string, lang: 'he' | 'en'): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

// ---- price list ----

const KIND_ORDER: Record<string, number> = { personal: 0, couples: 1 };

export function sortPrices(prices: PriceEntry[]): PriceEntry[] {
  const k = (kind: string): number => KIND_ORDER[kind] ?? 2;
  return [...prices].sort((a, b) => k(a.kind) - k(b.kind) || a.size - b.size || a.level - b.level);
}

export function isLive(prices: PriceEntry[], kind: string, size: number, level: number): boolean {
  return prices.some((p) => p.kind === kind && p.size === size && p.level === level);
}
