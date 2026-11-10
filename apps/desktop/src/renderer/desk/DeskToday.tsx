import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Appointment, Tour } from '@omni/api-contract';
import { dayRange, formatRange, todayLocal } from '@omni/client-core';
import type { StaffRole } from '../app/actingRole';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { appointmentHue } from '../calendar/AppointmentBlock';
import { Banner } from '../ui/Banner';
import { Spinner } from '../ui/Spinner';
import { fetchToursOver } from '../tours/api';
import { firstName } from '../tours/format';
import '../tours/tours.css';
import { fetchCalendar } from './api';

type Entry = { kind: 'tour'; tour: Tour } | { kind: 'appointment'; appointment: Appointment };
const startOf = (e: Entry) => (e.kind === 'tour' ? e.tour.starts_at : e.appointment.starts_at);

/** Desk Home, first half: today's branch appointments of every provider (as the phone's DeskToday). A row opens the calendar on it. */
export function DeskToday({
  branchId,
  role,
  refresh,
  onOpen,
  seesTours = false,
  onOpenTour,
}: {
  branchId: string;
  role: StaffRole;
  /** Changes after a booking here, and the day is read again. */
  refresh: number;
  onOpen: (a: Appointment) => void;
  /** The acting role sees tours (D380): today's are listed among the appointments, with their marks. */
  seesTours?: boolean;
  onOpenTour?: ((tour: Tour) => void) | undefined;
}) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [rows, setRows] = useState<Appointment[] | null>(null);
  const [tours, setTours] = useState<Tour[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toursFailure, setToursFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    void fetchCalendar(branchId, role, dayRange(todayLocal())).then((r) => {
      if (mine !== seq.current) return;
      setFailure(failureOf(r));
      if (r.ok) setRows(r.data);
    });
    return () => {
      seq.current += 1;
    };
  }, [branchId, role, refresh]);

  useEffect(() => {
    if (!seesTours) {
      setTours([]);
      setToursFailure(null);
      return;
    }
    let live = true;
    void fetchToursOver(branchId, role, dayRange(todayLocal())).then((r) => {
      if (!live) return;
      setToursFailure(failureOf(r));
      setTours(r.ok ? r.data : []);
    });
    return () => {
      live = false;
    };
  }, [branchId, role, refresh, seesTours]);

  const renderTour = (x: Tour) => (
    <button
      key={`tour-${x.id}`}
      type="button"
      className="desk-row desk-row-tour"
      data-testid={`desk-tour-${x.id}`}
      onClick={() => onOpenTour?.(x)}
    >
      <bdi className="desk-time" dir="ltr">
        {formatRange(x.starts_at, x.ends_at)}
      </bdi>
      <span className="desk-what" dir="auto">
        {t('tours.label')}
      </span>
      <span className="desk-who" dir="auto">
        {firstName(x) ?? t('tours.erased')}
      </span>
      <span className="desk-who" dir="auto">
        {x.giver_name}
      </span>
      <span className="desk-marks">
        {x.attended !== null ? <span className="desk-tag">{t(x.attended ? 'tours.attendance.came' : 'tours.attendance.didnt')}</span> : null}
        {x.joined ? <span className="desk-tag">{t('tours.joined.yes')}</span> : null}
      </span>
    </button>
  );

  const renderAppointment = (a: Appointment) => {
    const cancelled = a.status === 'cancelled';
    return (
      <button
        key={a.id}
        type="button"
        className={`desk-row${cancelled ? ' desk-row-cancelled' : ''}`}
        style={{ '--hue': appointmentHue(a) } as CSSProperties}
        data-testid={`desk-appt-${a.id}`}
        onClick={() => onOpen(a)}
      >
        <bdi className="desk-time" dir="ltr">
          {formatRange(a.starts_at, a.ends_at)}
        </bdi>
        <span className="desk-what" dir="auto">
          {lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he}
        </span>
        <span className="desk-who" dir="auto">
          {[a.member.display_name, a.partner_display_name].filter(Boolean).join(' + ')}
        </span>
        <span className="desk-who" dir="auto">
          {a.provider.display_name ?? ''}
        </span>
        {cancelled ? <span className="desk-tag">{t('appointments.cancelled')}</span> : null}
        {a.history ? <span className="desk-tag">{t('appointments.historyTag')}</span> : null}
      </button>
    );
  };

  // Tours and appointments in one list by start time; on a tie the appointment comes first.
  const entries: Entry[] = [
    ...(rows ?? []).map((appointment): Entry => ({ kind: 'appointment', appointment })),
    ...tours.map((tour): Entry => ({ kind: 'tour', tour })),
  ].sort((l, r) => startOf(l).localeCompare(startOf(r)) || (l.kind === r.kind ? 0 : l.kind === 'appointment' ? -1 : 1));

  return (
    <section className="desk-today" aria-labelledby="desk-today-h">
      <h2 id="desk-today-h" className="desk-heading">
        {t('home.today')}
      </h2>
      {failure ?? toursFailure ? <Banner tone="danger">{failureText((failure ?? toursFailure)!)}</Banner> : null}
      {rows === null && !failure ? <Spinner /> : null}
      {rows?.length === 0 && tours.length === 0 ? <p className="desk-empty">{t('home.todayEmpty')}</p> : null}
      <div className="desk-rows">
        {entries.map((e) => (e.kind === 'tour' ? renderTour(e.tour) : renderAppointment(e.appointment)))}
      </div>
    </section>
  );
}
