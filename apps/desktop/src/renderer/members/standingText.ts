import type { SeriesWriteResult, StandingOccurrence } from '@omni/api-contract';
import { localDate, ownSkipKey } from '@omni/client-core';
import { errorMessage, formFor } from '@omni/strings';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';

/** `YYYY-MM-DD` to a civil date; noon UTC is the same date in Asia/Jerusalem all year. */
export const parseDay = (iso: string) => localDate(`${iso}T12:00:00Z`);

/**
 * Words for the reason code of a skipped occurrence (phone `useSkipText`): its own copy, otherwise the shared error
 * text. The skip copy names the member, so it takes the member's form of address.
 */
export function useSkipText(): (code: string | undefined, memberForm?: string | null) => string {
  const { t, tAbout, lang } = useLocale();
  return (code, memberForm) => {
    const own = ownSkipKey(code);
    if (own) return tAbout(memberForm, own);
    try {
      const text = errorMessage((code ?? 'UNKNOWN') as Parameters<typeof errorMessage>[0], { lang, form: formFor(null) });
      if (typeof text === 'string' && text.length > 0) return text;
    } catch {
      // A code this build has no copy for falls through to the generic message.
    }
    return t('common.unexpectedError');
  };
}

/** The date of a skipped occurrence and why, as the phone words it. */
export function useSkippedLine(memberForm: string | null | undefined): (o: StandingOccurrence) => string {
  const { t } = useLocale();
  const dates = useDateText();
  const skipText = useSkipText();
  return (o) => t('standing.skipped', { date: dates.long(parseDay(o.local_date)), reason: skipText(o.reason, memberForm) });
}

/**
 * What a create, change or stop did, one line each (the phone's in-form summary): how many were booked, how many
 * cancelled, and every skipped date with its reason. A stop says only the cancelled count.
 */
export function useSummaryLines(memberForm: string | null | undefined): (r: SeriesWriteResult, kind: 'save' | 'stop') => string[] {
  const { t } = useLocale();
  const skippedLine = useSkippedLine(memberForm);
  return (r, kind) => {
    const lines: string[] = [];
    const occ = r.occurrences ?? [];
    if (kind === 'save') {
      const booked = occ.filter((o) => o.outcome === 'booked').length;
      lines.push(booked === 1 ? t('standing.summaryBookedOne') : t('standing.summaryBooked', { n: booked }));
    }
    const cancelled = r.cancelled?.length ?? 0;
    if (kind === 'stop' || cancelled > 0) lines.push(cancelled === 1 ? t('standing.summaryCancelledOne') : t('standing.summaryCancelled', { n: cancelled }));
    for (const o of occ) if (o.outcome === 'skipped') lines.push(skippedLine(o));
    return lines;
  };
}
