import type { Appointment } from '@omni/api-contract';
import { useCallback } from 'react';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { formatRange, localDate } from './time';

type Timed = Pick<Appointment, 'starts_at' | 'ends_at'> & Partial<Pick<Appointment, 'provider'>>;

/**
 * The detail lines of a confirmation window, read from the appointment the write returned (so a move shows the new
 * time): "יום שני, 3 בנובמבר, 10:00–11:00", then optionally "עם {provider}".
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
