import { useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, AppointmentSearchHit, Tour } from '@omni/api-contract';
import { localDate, type PlainDate } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { searchAppointments } from '../appointments/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import type { ActingRole } from './api';
import { useDateText } from './dates';
import { ListRow, type Row } from './ListRow';

const PAGE = 50;

type Hit = { row: Row; upcoming: boolean };
type Loaded = { key: string; hits: Hit[]; next: string | null };

/** A hit the client knows how to draw; one of another kind, or without its body, is skipped. */
const rowOf = (h: AppointmentSearchHit): Row | null =>
  h.kind === 'appointment' && h.appointment ? { kind: 'appt', a: h.appointment } : h.kind === 'tour' && h.tour ? { kind: 'tour', tour: h.tour } : null;

/**
 * The confirmed appointments and tours matching `term` (already trimmed and at least two characters), in the server's
 * order: the upcoming part, then the history part, each under a heading per local day, with Load more for the next page
 * (S31, D538, D539). It searches everything the acting role sees: no provider or type filter applies. A read for an
 * older term that answers late is dropped.
 */
export function SearchResults({
  branchId,
  role,
  term,
  refresh,
  selectedId,
  selectedTourId,
  onOpen,
  onOpenTour,
}: {
  branchId: string;
  role: ActingRole;
  term: string;
  /** Changes after a write (the calendar's reload tick): the first page is read again for the same term. */
  refresh: number;
  selectedId: string | null;
  selectedTourId: string | null;
  onOpen: (id: string, appt: Appointment) => void;
  onOpenTour?: ((tour: Tour) => void) | undefined;
}) {
  const { t } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const key = `${branchId}|${role}|${term}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [paging, setPaging] = useState(false);
  const seq = useRef(0);

  const toHits = (data: AppointmentSearchHit[]): Hit[] =>
    data.flatMap((h) => {
      const row = rowOf(h);
      return row ? [{ row, upcoming: h.upcoming }] : [];
    });

  useEffect(() => {
    const n = ++seq.current;
    setFailure(null);
    setPaging(false);
    void searchAppointments(branchId, role, { search: term, limit: String(PAGE) }).then((r) => {
      if (n !== seq.current) return;
      setFailure(failureOf(r));
      if (r.ok) setLoaded({ key, hits: toHits(r.data.data), next: r.data.page.has_more ? (r.data.page.next_cursor ?? null) : null });
    });
    return () => void ++seq.current; // an answer for an older term, or after unmount, is dropped
  }, [key, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = loaded?.key === key ? loaded : null;
  const parts = useMemo(() => {
    const out: { id: 'upcoming' | 'history'; days: { day: PlainDate; items: Row[] }[] }[] = [];
    for (const id of ['upcoming', 'history'] as const) {
      const days: { day: PlainDate; items: Row[] }[] = [];
      for (const h of shown?.hits ?? []) {
        if (h.upcoming !== (id === 'upcoming')) continue;
        const day = localDate(h.row.kind === 'appt' ? h.row.a.starts_at : h.row.tour.starts_at);
        const last = days[days.length - 1];
        if (last && last.day.equals(day)) last.items.push(h.row);
        else days.push({ day, items: [h.row] });
      }
      if (days.length > 0) out.push({ id, days });
    }
    return out;
  }, [shown]);

  const loadMore = async () => {
    if (!shown?.next) return;
    const n = ++seq.current;
    setPaging(true);
    const r = await searchAppointments(branchId, role, { search: term, limit: String(PAGE), cursor: shown.next });
    if (n !== seq.current) return;
    setPaging(false);
    setFailure(failureOf(r));
    if (r.ok) setLoaded({ key, hits: [...shown.hits, ...toHits(r.data.data)], next: r.data.page.has_more ? (r.data.page.next_cursor ?? null) : null });
  };

  return (
    <div className="lv" data-testid="search-results">
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {shown === null && !failure ? <Spinner /> : null}
      {shown && parts.length === 0 ? <p className="lv-empty">{t('appointments.search.empty')}</p> : null}
      {parts.map((p) => (
        <section key={p.id} className="lv-partgroup" data-search-part={p.id}>
          <h2 className="lv-part">{t(p.id === 'upcoming' ? 'appointments.upcoming' : 'appointments.history')}</h2>
          {p.days.map((s) => {
            const dayKey = s.day.toString();
            return (
              <section key={`${p.id}-${dayKey}`} className="lv-day" data-list-day={dayKey}>
                <h3 className="lv-heading">{dateText.day(s.day)}</h3>
                {s.items.map((row) => (
                  <ListRow
                    key={row.kind === 'tour' ? `tour-${row.tour.id}` : row.a.id}
                    row={row}
                    showProvider
                    selectedId={selectedId}
                    selectedTourId={selectedTourId}
                    onOpen={onOpen}
                    onOpenTour={onOpenTour}
                  />
                ))}
              </section>
            );
          })}
        </section>
      ))}
      {shown?.next ? (
        <Button variant="secondary" busy={paging} onClick={() => void loadMore()}>
          {t('appointments.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
