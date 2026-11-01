import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Appointment, Observance } from '@omni/api-contract';
import { formatRange, groupByDay, groupSpan } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { fetchAppointments } from '../appointments/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { appointmentHue } from './AppointmentBlock';
import { fetchObservances, type ActingRole } from './api';
import { useDateText } from './dates';
import { observanceLabel, observancesOn } from './observances';

const PAGE = 50;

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
}: {
  branchId: string;
  role: ActingRole;
  providerId: string | null;
  /** Type ids the type filter hides (D260); the rows of those types are left out of the list. */
  hiddenTypes?: ReadonlySet<string> | undefined;
  refresh: number;
  selectedId: string | null;
  onOpen: (id: string, appt: Appointment) => void;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const key = `${branchId}|${role}|${providerId ?? ''}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [paging, setPaging] = useState(false);
  const [observances, setObservances] = useState<Observance[]>([]);
  const seq = useRef(0);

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
  const sections = useMemo(() => groupByDay(visibleRows), [visibleRows]);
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
      {shown && visibleRows.length === 0 ? <p className="lv-empty">{t('appointments.empty.upcoming')}</p> : null}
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
            {s.items.map((a) => (
              <button
                key={a.id}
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
                  {[a.member.display_name, a.partner_display_name].filter(Boolean).join(' + ') || '—'}
                </span>
                <span className="lv-meta" dir="auto">
                  {[lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he, providerId ? null : a.provider.display_name]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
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
