import type { MonthKindTotals, MonthTotals, PriceEntry } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';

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

// ---- day ranges (YYYY-MM-DD, Asia/Jerusalem); the same rules as sales/SalesRules.kt ----

const day = (s: string): Temporal.PlainDate => Temporal.PlainDate.from(s);

/** The opening range: the 1st of the month 11 months before today's month, and today (Asia/Jerusalem). */
export function defaultDayRange(now: Temporal.Instant): { from: string; to: string } {
  const today = now.toZonedDateTimeISO(TZ).toPlainDate();
  return { from: today.with({ day: 1 }).subtract({ months: 11 }).toString(), to: today.toString() };
}

/** Calendar months touched from `from` through `to`, both counted. */
function monthsTouched(from: Temporal.PlainDate, to: Temporal.PlainDate): number {
  return (to.year - from.year) * 12 + (to.month - from.month) + 1;
}

export function dayRangeProblem(from: string, to: string): 'order' | 'tooLong' | null {
  const f = day(from);
  const t = day(to);
  if (Temporal.PlainDate.compare(t, f) < 0) return 'order';
  if (monthsTouched(f, t) > MAX_MONTHS) return 'tooLong';
  return null;
}

/** The earliest and latest day From may take. */
export function fromBounds(to: string): { min: string; max: string } {
  return { min: day(to).with({ day: 1 }).subtract({ months: MAX_MONTHS - 1 }).toString(), max: to };
}

/** The earliest and latest day To may take. */
export function toBounds(from: string, today: string): { min: string; max: string } {
  const lastAllowed = day(from).with({ day: 1 }).add({ months: MAX_MONTHS - 1 }).with({ day: 31 }, { overflow: 'constrain' });
  const t = day(today);
  return { min: from, max: (Temporal.PlainDate.compare(lastAllowed, t) < 0 ? lastAllowed : t).toString() };
}

/** The days of `month` (YYYY-MM) the range covers, or null when it covers the whole month (or none of it). */
export function monthCoverage(month: string, from: string, to: string): { first: string; last: string } | null {
  const first = day(`${month}-01`);
  const last = first.with({ day: first.daysInMonth });
  const f = day(from);
  const t = day(to);
  const a = Temporal.PlainDate.compare(f, first) > 0 ? f : first;
  const b = Temporal.PlainDate.compare(t, last) < 0 ? t : last;
  if (Temporal.PlainDate.compare(a, b) > 0) return null;
  if (a.equals(first) && b.equals(last)) return null;
  return { first: a.toString(), last: b.toString() };
}

/** "1.11–26.11": day.month without leading zeros; shown left to right in both languages. */
export function formatCoverage(first: string, last: string): string {
  const f = day(first);
  const l = day(last);
  return `${f.day}.${f.month}–${l.day}.${l.month}`;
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
