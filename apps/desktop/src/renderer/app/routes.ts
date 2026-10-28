import type { StringKey } from '@omni/strings';

// Plan 2 adds more sections; each carries the catalog key of its label.
export const SECTIONS = ['desk', 'calendar', 'members', 'branch', 'inbox', 'account'] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, StringKey> = {
  desk: 'tabs.home',
  calendar: 'shell.nav.calendar',
  members: 'members.title',
  branch: 'tabs.branch',
  inbox: 'tabs.inbox',
  account: 'tabs.account',
};

/** The desk (D238) is for a receptionist and a manager only. */
export const hasDesk = (role: string | null | undefined): boolean => role === 'receptionist' || role === 'manager';

/** The sections the acting role sees, in sidebar order. */
export const sectionsFor = (role: string | null | undefined): Section[] => SECTIONS.filter((s) => s !== 'desk' || hasDesk(role));
