/** A Phosphor duotone icon in the current text colour (D445): the tone layer at 20%, then the outline. */
import { ICONS, type IconName } from './icons';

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
    >
      <path d={tone} opacity={0.2} />
      <path d={line} />
    </svg>
  );
}
