import type { CSSProperties } from 'react';
import type { Appointment, Tour } from '@omni/api-contract';
import { formatRange } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { useTourText } from '../tours/format';
import '../tours/tours.css';
import { appointmentHue, partyNames } from './AppointmentBlock';

export type Row = { kind: 'appt'; a: Appointment } | { kind: 'tour'; tour: Tour };

/**
 * One row of a list: an appointment or a tour, as the list view and the search results draw it. `showProvider` adds the
 * provider (or the tour's giver) to the second line, as it is when the list is not narrowed to one person.
 */
export function ListRow({
  row,
  showProvider,
  selectedId,
  selectedTourId,
  onOpen,
  onOpenTour,
}: {
  row: Row;
  showProvider: boolean;
  selectedId: string | null;
  selectedTourId: string | null;
  onOpen: (id: string, appt: Appointment) => void;
  onOpenTour?: ((tour: Tour) => void) | undefined;
}) {
  const tourText = useTourText();
  const { t, lang } = useLocale();
  if (row.kind === 'tour') {
    const x = row.tour;
    const text = tourText(x);
    return (
      <button
        type="button"
        className="lv-row lv-row-tour"
        data-list-row
        data-tour={x.id}
        title={text.full}
        aria-label={text.full}
        aria-pressed={x.id === selectedTourId}
        onClick={() => onOpenTour?.(x)}
      >
        <bdi className="lv-time" dir="ltr">
          {formatRange(x.starts_at, x.ends_at)}
        </bdi>
        <span className="lv-name" dir="auto" data-row-name>
          {x.guest ? x.guest.name : t('tours.label')}
        </span>
        <span className="lv-meta" dir="auto">
          {[t('tours.label'), showProvider ? x.giver_name : null].filter(Boolean).join(' · ')}
        </span>
      </button>
    );
  }
  const a = row.a;
  return (
    <button
      type="button"
      className={`lv-row${a.status === 'cancelled' ? ' mv-chip-cancelled' : ''}`}
      style={{ '--hue': appointmentHue(a) } as CSSProperties}
      data-list-row
      data-appt={a.id}
      aria-pressed={a.id === selectedId}
      onClick={() => onOpen(a.id, a)}
    >
      <bdi className="lv-time" dir="ltr">
        {formatRange(a.starts_at, a.ends_at)}
      </bdi>
      <span className="lv-name" dir="auto" data-row-name>
        {partyNames(a)}
      </span>
      <span className="lv-meta" dir="auto">
        {[lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he, showProvider ? a.provider.display_name : null].filter(Boolean).join(' · ')}
      </span>
    </button>
  );
}
