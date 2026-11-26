import { useCallback } from 'react';
import type { Tour } from '@omni/api-contract';
import { formatRange } from '@omni/client-core';
import { useT } from '../app/Providers';

/** The guest's first name, or null once the details were erased. */
export const firstName = (tour: Pick<Tour, 'guest'>): string | null => tour.guest?.name.trim().split(/\s+/)[0] ?? null;

/**
 * What a tour block says: `short` is the label and the first name, `name` the first name alone (the label once the
 * guest was erased, so a block is never empty). The full text
 * (`tours.a11y`) is its accessible name and tooltip, so colour is never the only cue.
 */
export function useTourText() {
  const t = useT();
  return useCallback(
    (tour: Tour) => {
      const time = formatRange(tour.starts_at, tour.ends_at);
      const first = firstName(tour);
      return {
        name: first || t('tours.label'),
        short: first ? `${t('tours.label')} · ${first}` : t('tours.label'),
        full: tour.guest ? t('tours.a11y', { name: tour.guest.name, time, giver: tour.giver_name }) : t('tours.a11yErased', { time, giver: tour.giver_name }),
        time,
      };
    },
    [t],
  );
}
