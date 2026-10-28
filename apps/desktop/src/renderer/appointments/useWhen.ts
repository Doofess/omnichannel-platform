import { useCallback } from 'react';
import type { Appointment } from '@omni/api-contract';
import { formatRange, localDate } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';

type Timed = Pick<Appointment, 'starts_at' | 'ends_at'> & Partial<Pick<Appointment, 'provider'>>;

/**
 * The detail lines of a summary window (the phone's useWhenLines), read from the appointment the write returned, so a
 * move shows the new time: "Monday, 26 October, 09:00-10:00", then optionally "With {provider}".
 */
export function useWhenLines() {
  const dates = useDateText();
  const { t } = useLocale();
  return useCallback(
    (appt: Timed, opts: { provider?: boolean; providerName?: string } = {}): string[] => {
      if (typeof appt.starts_at !== 'string' || typeof appt.ends_at !== 'string') return [];
      const lines = [`${dates.day(localDate(appt.starts_at))}, ⁦${formatRange(appt.starts_at, appt.ends_at)}⁩`];
      const name = opts.providerName ?? (opts.provider ? appt.provider?.display_name : undefined);
      if (name) lines.push(t('appointments.with', { name }));
      return lines;
    },
    [dates, t],
  );
}
