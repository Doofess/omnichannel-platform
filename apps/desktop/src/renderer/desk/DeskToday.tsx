import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Appointment } from '@omni/api-contract';
import { dayRange, formatRange, todayLocal } from '@omni/client-core';
import type { StaffRole } from '../app/actingRole';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { appointmentHue } from '../calendar/AppointmentBlock';
import { Banner } from '../ui/Banner';
import { Spinner } from '../ui/Spinner';
import { fetchCalendar } from './api';

/** Desk Home, first half: today's branch appointments of every provider (as the phone's DeskToday). A row opens the calendar on it. */
export function DeskToday({
  branchId,
  role,
  refresh,
  onOpen,
}: {
  branchId: string;
  role: StaffRole;
  /** Changes after a booking here, and the day is read again. */
  refresh: number;
  onOpen: (a: Appointment) => void;
}) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [rows, setRows] = useState<Appointment[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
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

  return (
    <section className="desk-today" aria-labelledby="desk-today-h">
      <h2 id="desk-today-h" className="desk-heading">
        {t('home.today')}
      </h2>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {rows === null && !failure ? <Spinner /> : null}
      {rows?.length === 0 ? <p className="desk-empty">{t('home.todayEmpty')}</p> : null}
      <div className="desk-rows">
        {rows?.map((a) => {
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
        })}
      </div>
    </section>
  );
}
