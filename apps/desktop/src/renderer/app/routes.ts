import type { StringKey } from '@omni/strings';
import type { TitleIconName } from '../ui/TitleIcon';

// Plan 2 adds more sections; each carries the catalog key of its label.
export const SECTIONS = ['desk', 'requests', 'calendar', 'members', 'sales', 'staff', 'branch', 'inbox', 'account'] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, StringKey> = {
  desk: 'tabs.home',
  requests: 'requests.title',
  calendar: 'shell.nav.calendar',
  members: 'members.title',
  sales: 'sales.title',
  staff: 'staff.title',
  branch: 'tabs.branch',
  inbox: 'tabs.inbox',
  account: 'tabs.settings',
};

/** The icon of each section, in the side menu and beside the page title (D437). */
export const SECTION_ICON: Record<Section, TitleIconName> = {
  desk: 'house',
  requests: 'check-circle',
  calendar: 'calendar-dots',
  members: 'users',
  sales: 'receipt',
  staff: 'identification-badge',
  branch: 'map-pin',
  inbox: 'bell',
  account: 'gear',
};

/** The sections the acting role sees, in sidebar order. `requests` shows only for a role with a request permission, `sales` only for one that may see sales (D328), `desk` for members.desk_verify and `staff` for staff.admin (D335). */
export const sectionsFor = (
  _role: string | null | undefined,
  opts: { requests?: boolean; sales?: boolean; desk?: boolean; staff?: boolean } = {},
): Section[] =>
  SECTIONS.filter(
    (s) =>
      (s !== 'desk' || opts.desk === true) &&
      (s !== 'requests' || opts.requests === true) &&
      (s !== 'sales' || opts.sales === true) &&
      (s !== 'staff' || opts.staff === true),
  );
