import type { StringKey } from '@omni/strings';

type Say = (key: StringKey, args?: Record<string, string | number>) => string;

/**
 * A person's tenure as words (S05, D511): `{years, months}` from `tenure()`, or null for no tenure. Under a month reads
 * "less than a month"; both parts join with `both` (months 1 or 2) or `bothCount` (3 or more), which Hebrew spells apart.
 */
export function tenureText(parts: { years: number; months: number } | null, t: Say): string | null {
  if (parts === null) return null;
  const { years, months } = parts;
  if (years === 0 && months === 0) return t('staff.tenure.label', { tenure: t('staff.tenure.lessThanMonth') });
  const y = years === 0 ? null : years === 1 ? t('staff.tenure.yearOne') : years === 2 ? t('staff.tenure.yearTwo') : t('staff.tenure.years', { n: years });
  const m = months === 0 ? null : months === 1 ? t('staff.tenure.monthOne') : months === 2 ? t('staff.tenure.monthTwo') : t('staff.tenure.months', { n: months });
  const words = y !== null && m !== null ? t(months >= 3 ? 'staff.tenure.bothCount' : 'staff.tenure.both', { years: y, months: m }) : (y ?? m ?? '');
  return t('staff.tenure.label', { tenure: words });
}
