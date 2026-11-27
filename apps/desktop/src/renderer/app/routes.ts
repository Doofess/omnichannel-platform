import type { StringKey } from '@omni/strings';
import type { TitleIconName } from '../ui/TitleIcon';

// Plan 2 adds more sections; each carries the catalog key of its label.
export const SECTIONS = ['desk', 'activity', 'calendar', 'members', 'sales', 'staff', 'branch', 'account'] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, StringKey> = {
  desk: 'tabs.home',
  activity: 'tabs.activity',
  calendar: 'shell.nav.calendar',
  members: 'members.title',
  sales: 'sales.title',
  staff: 'staff.title',
  branch: 'tabs.branch',
  account: 'tabs.settings',
};

/** The icon of each section, in the side menu and beside the page title (D437). */
export const SECTION_ICON: Record<Section, TitleIconName> = {
  desk: 'house',
  activity: 'bell',
  calendar: 'calendar-blank',
  members: 'users',
  sales: 'receipt',
  staff: 'user-circle-gear',
  branch: 'map-pin',
  account: 'gear-six',
};

/** The sections the acting role sees, in sidebar order. `activity` shows for every staff role, `sales` only for one that may see sales (D328), `desk` for members.desk_verify and `staff` for staff.admin (D335). */
export const sectionsFor = (
  _role: string | null | undefined,
  opts: { sales?: boolean; desk?: boolean; staff?: boolean } = {},
): Section[] =>
  SECTIONS.filter(
    (s) =>
      (s !== 'desk' || opts.desk === true) &&
      (s !== 'sales' || opts.sales === true) &&
      (s !== 'staff' || opts.staff === true),
  );
