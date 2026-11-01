import type { Appointment } from '@omni/api-contract';
import type { ColourKey } from '@omni/booking-domain';
import type { ThemeColors } from '../theme/tokens';

/** The hex of one palette colour in the current theme. */
export function swatch(theme: Pick<ThemeColors, 'palette'>, key: ColourKey): string {
  return theme.palette[key];
}

/** A #RRGGBB colour at the given opacity, as #RRGGBBAA. */
export function tint(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${hex}${a.toString(16).padStart(2, '0').toUpperCase()}`;
}

export const BLOCK_TINT = 0.16;

/**
 * How one appointment is drawn: the viewer's swatch over a 16% tint, or, when cancelled, a neutral dashed bar on the
 * plain surface (never the user colour, never dimmed).
 */
export function look(
  colors: ThemeColors,
  appt: Pick<Appointment, 'colour' | 'status'>,
): { cancelled: boolean; fill: string; bar: string } {
  if (appt.status === 'cancelled') return { cancelled: true, fill: colors.surface, bar: colors.muted };
  const hex = swatch(colors, appt.colour.key);
  return { cancelled: false, fill: tint(hex, BLOCK_TINT), bar: hex };
}
