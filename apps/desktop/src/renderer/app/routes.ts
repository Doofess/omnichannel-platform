import type { StringKey } from '@omni/strings';

// Plan 2 adds more sections; each carries the catalog key of its label.
export const SECTIONS = ['calendar', 'inbox', 'account'] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, StringKey> = {
  calendar: 'shell.nav.calendar',
  inbox: 'tabs.inbox',
  account: 'tabs.account',
};
