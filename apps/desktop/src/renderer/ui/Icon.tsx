/** A Phosphor duotone icon in the current text colour (D445): the tone layer at 20%, then the outline. */
import type { ReactNode } from 'react';
import { ICONS, type IconName } from './icons';
import './ui.css';

/** The icons that point along the reading direction and so mirror in a right-to-left page: the phone app's `autoMirror` icons. */
export const MIRRORS_IN_RTL: ReadonlySet<IconName> = new Set<IconName>(['caret-left', 'caret-right', 'list-bullets']);

/**
 * `tone={false}` draws the outline alone, for an icon on its own filled accent disc, where the tone layer would show as a
 * darker patch. `children` are drawn after the paths and `day` sets `data-day`: both are for `TodayCalendarIcon`.
 */
export function Icon({
  name,
  size = 20,
  tone: withTone = true,
  day,
  children,
}: {
  name: IconName;
  size?: number;
  tone?: boolean;
  day?: number;
  children?: ReactNode;
}) {
  const { tone, line } = ICONS[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      data-mirror={MIRRORS_IN_RTL.has(name) ? 'rtl' : undefined}
      data-day={day}
    >
      {withTone && <path d={tone} opacity={0.2} />}
      <path d={line} />
      {children}
    </svg>
  );
}
