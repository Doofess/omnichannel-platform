import { ICONS, type IconName } from './icons';

/** Temporary (D445, task 1): the old snake-case names, until the call sites are renamed in task 2. */
const LEGACY = {
  home: 'house',
  date_range: 'calendar-dots',
  place: 'map-pin',
  notifications: 'bell',
  settings: 'gear',
  group: 'users',
  task_alt: 'check-circle',
  receipt_long: 'receipt',
  badge: 'identification-badge',
  wb_twilight: 'sun-horizon',
  wb_sunny: 'sun',
  nights_stay: 'cloud-moon',
  bedtime: 'moon-stars',
} as const satisfies Record<string, IconName>;

export type TitleIconName = IconName | keyof typeof LEGACY;

/** A page icon in the text colour: beside each page title and before each side-menu name (D437). */
export function TitleIcon({ name, size = 20 }: { name: TitleIconName; size?: number }) {
  const resolved: IconName = name in LEGACY ? LEGACY[name as keyof typeof LEGACY] : (name as IconName);
  const { tone, line } = ICONS[resolved];
  // Temporary: data-icon keeps the name the call site passed, so the old tests hold until task 2.
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false" data-icon={name}>
      <path d={tone} opacity={0.2} />
      <path d={line} />
    </svg>
  );
}
