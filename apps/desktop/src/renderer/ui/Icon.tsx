/** A Phosphor duotone icon in the current text colour (D445): the tone layer at 20%, then the outline. */
import { ICONS, type IconName } from './icons';

/** The icons that point along the reading direction and so mirror in a right-to-left page: the phone app's `autoMirror` icons. */
export const MIRRORS_IN_RTL: ReadonlySet<IconName> = new Set<IconName>(['caret-left', 'caret-right']);

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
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
    >
      <path d={tone} opacity={0.2} />
      <path d={line} />
    </svg>
  );
}
