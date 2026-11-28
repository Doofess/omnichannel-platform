import { useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Observance, Tour } from '@omni/api-contract';
import { addDays, groupSpan, localDate, rangeOf, todayLocal, type PlainDate } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { fetchAppointments } from '../appointments/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { fetchToursOver } from '../tours/api';
import { fetchObservances, type ActingRole } from './api';
import { useDateText } from './dates';
import { ListRow, type Row } from './ListRow';
import { observanceLabel, observancesOn } from './observances';
import { TOURS_FILTER_ID } from './typeFilterPref';

const PAGE = 50;

/** Tours are read this far ahead when the appointments' own pages end first. */
const TOUR_HORIZON_DAYS = 30;

type Loaded = { key: string; rows: Appointment[]; next: string | null };

/**
 * Upcoming appointments grouped by date, in the order the server sent them (the phone staff list). `providerId` null
 * means every provider. `refresh` changes after a write, and the first page is read again. A row opens its details.
 */
export function ListView({
  branchId,
  role,
  providerId,
  hiddenTypes,
  refresh,
  selectedId,
  onOpen,
  withTours = false,
  selectedTourId = null,
  onOpenTour,
}: {
  branchId: string;
  role: ActingRole;
  providerId: string | null;
  /** Type ids the type filter hides (D260); the rows of those types are left out of the list. */
  hiddenTypes?: ReadonlySet<string> | undefined;
  refresh: number;
  selectedId: string | null;
  onOpen: (id: string, appt: Appointment) => void;
  /** The acting role sees tours (D380): they are read up to the last loaded appointment's day and listed by start. */
  withTours?: boolean;
  selectedTourId?: string | null;
  onOpenTour?: ((tour: Tour) => void) | undefined;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const key = `${branchId}|${role}|${providerId ?? ''}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [paging, setPaging] = useState(false);
  const [observances, setObservances] = useState<Observance[]>([]);
  const [tourList, setTourList] = useState<{ key: string; rows: Tour[] } | null>(null);
  const seq = useRef(0);
  const tourSeq = useRef(0);

  const query = (cursor?: string) => ({
    view: 'upcoming' as const,
    limit: PAGE,
    ...(providerId ? { provider_staff_id: providerId } : {}),
    ...(cursor ? { cursor } : {}),
  });

  useEffect(() => {
    const n = ++seq.current;
    void fetchAppointments(branchId, role, query()).then((r) => {
      if (n !== seq.current) return;
      setFailure(failureOf(r));
      if (r.ok) setLoaded({ key, rows: r.data.data, next: r.data.page.has_more ? (r.data.page.next_cursor ?? null) : null });
    });
    return () => void ++seq.current; // a read that answers after a filter change or unmount is dropped
  }, [key, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = loaded?.key === key ? loaded : null;
  const visibleRows = useMemo(() => (shown?.rows ?? []).filter((a) => !hiddenTypes?.has(a.type.id)), [shown, hiddenTypes]);
  const toursHidden = hiddenTypes?.has(TOURS_FILTER_ID) ?? false;

  // Tours reach as far as the appointments loaded: to the end of the last one's day while more pages follow, and at
  // least TOUR_HORIZON_DAYS ahead once they have all been read, so the two kinds interleave without a gap.
  const lastApptDay: PlainDate | null = shown && shown.rows.length > 0 ? localDate(shown.rows[shown.rows.length - 1]!.starts_at) : null;
  const horizon = addDays(todayLocal(), TOUR_HORIZON_DAYS);
  const tourTo: PlainDate | null = !shown ? null : shown.next && lastApptDay ? lastApptDay : lastApptDay && lastApptDay.toString() > horizon.toString() ? lastApptDay : horizon;
  const tourKey = `${key}|${tourTo?.toString() ?? ''}|${refresh}`;
  useEffect(() => {
    if (!withTours || toursHidden || !tourTo) return;
    const n = ++tourSeq.current;
    void fetchToursOver(branchId, role, rangeOf(todayLocal(), tourTo), providerId).then((r) => {
      if (n !== tourSeq.current) return;
      if (r.ok) setTourList({ key: tourKey, rows: r.data });
    });
    return () => void ++tourSeq.current;
  }, [withTours, toursHidden, tourKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Like the appointments' 'upcoming' view (the server keeps confirmed rows whose end is after the read), a tour that has ended is left out.
  const shownTours = useMemo(() => {
    if (!withTours || toursHidden || tourList?.key !== tourKey) return [];
    const now = Date.now();
    return tourList.rows.filter((x) => Date.parse(x.ends_at) > now);
  }, [withTours, toursHidden, tourList, tourKey]);

  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [...visibleRows.map((a): Row => ({ kind: 'appt', a })), ...shownTours.map((tour): Row => ({ kind: 'tour', tour }))];
    const start = (r: Row) => Date.parse(r.kind === 'appt' ? r.a.starts_at : r.tour.starts_at);
    // The server's order stands for appointments; a tour goes in before the first row that starts after it.
    const out: Row[] = [];
    for (const r of all.filter((x) => x.kind === 'appt')) out.push(r);
    for (const r of all.filter((x) => x.kind === 'tour')) {
      const at = out.findIndex((x) => start(x) > start(r));
      out.splice(at === -1 ? out.length : at, 0, r);
    }
    return out;
  }, [visibleRows, shownTours]);
  const sections = useMemo(() => {
    const groups: { day: PlainDate; items: Row[] }[] = [];
    for (const r of rows) {
      const day = localDate(r.kind === 'appt' ? r.a.starts_at : r.tour.starts_at);
      const last = groups[groups.length - 1];
      if (last && last.day.equals(day)) last.items.push(r);
      else groups.push({ day, items: [r] });
    }
    return groups;
  }, [rows]);
  const span = groupSpan(sections);
  const from = span?.from;
  const to = span?.to;
  useEffect(() => {
    if (!from || !to) return;
    let alive = true;
    void fetchObservances(from, to).then((r) => {
      if (alive && r.ok) setObservances(r.data.observances);
    });
    return () => {
      alive = false;
    };
  }, [from, to]);

  const loadMore = async () => {
    if (!shown?.next) return;
    const n = ++seq.current;
    setPaging(true);
    const r = await fetchAppointments(branchId, role, query(shown.next));
    if (n !== seq.current) return;
    setPaging(false);
    setFailure(failureOf(r));
    if (r.ok) setLoaded({ key, rows: [...shown.rows, ...r.data.data], next: r.data.page.has_more ? (r.data.page.next_cursor ?? null) : null });
  };

  return (
    <div className="lv" data-testid="list-view">
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {shown === null && !failure ? <Spinner /> : null}
      {shown && rows.length === 0 ? <p className="lv-empty">{t('appointments.empty.upcoming')}</p> : null}
      {sections.map((s) => {
        const dayKey = s.day.toString();
        const names = observancesOn(dayKey, observances).map((o) => observanceLabel(o, lang));
        return (
          <section key={dayKey} className="lv-day" data-list-day={dayKey}>
            <h3 className="lv-heading">
              {dateText.day(s.day)}
              {names.map((n) => (
                <span key={n} className="mv-obs">
                  {n}
                </span>
              ))}
            </h3>
            {s.items.map((row) => (
              <ListRow
                key={row.kind === 'tour' ? `tour-${row.tour.id}` : row.a.id}
                row={row}
                showProvider={!providerId}
                selectedId={selectedId}
                selectedTourId={selectedTourId}
                onOpen={onOpen}
                onOpenTour={onOpenTour}
              />
            ))}
          </section>
        );
      })}
      {shown?.next ? (
        <Button variant="secondary" busy={paging} onClick={() => void loadMore()}>
          {t('appointments.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
