import { useEffect, useRef, useState } from 'react';
import type { Appointment } from '@omni/api-contract';
import { formatRange, localDate } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { fetchAppointment, type ActingRole } from './api';
import { useDateText } from './dates';
import { failureOf, useFailureText, type Failure } from './useCalendar';

/**
 * Read-only details of one appointment. It opens at once from the calendar's row and then re-reads the appointment, so
 * a stale list never decides what staff see; a failed re-read shows a banner and keeps the row's data.
 */
export function DetailPane({
  appt,
  branchId,
  role,
  onClose,
}: {
  appt: Appointment;
  branchId: string;
  role: ActingRole;
  onClose: () => void;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const [fresh, setFresh] = useState<Appointment | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let live = true;
    setFresh(null);
    setFailure(null);
    void fetchAppointment(branchId, appt.id, role).then((r) => {
      if (!live) return;
      setFailure(failureOf(r));
      if (r.ok) setFresh(r.data);
    });
    return () => {
      live = false;
    };
  }, [branchId, appt.id, role]);
  useEffect(() => heading.current?.focus(), [appt.id]);

  const a = fresh ?? appt;
  const typeName = lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he;
  const status = a.status === 'cancelled' ? t('appointments.cancelled') : t('calendar.status.confirmed');
  return (
    <aside className="detail" data-testid="detail-pane" aria-labelledby="detail-title">
      <div className="detail-head">
        <h3 id="detail-title" className="detail-title" tabIndex={-1} ref={heading}>
          {t('appointments.detail')}
        </h3>
        <Button variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <dl className="detail-list">
        <dt>{t('calendar.detail.member')}</dt>
        <dd>{a.member.display_name ?? '—'}</dd>
        {a.partner_display_name ? (
          <>
            <dt>{t('calendar.detail.partner')}</dt>
            <dd>{a.partner_display_name}</dd>
          </>
        ) : null}
        <dt>{t('calendar.detail.type')}</dt>
        <dd>{typeName}</dd>
        <dt>{t('calendar.detail.time')}</dt>
        <dd>
          <span>{dateText.long(localDate(a.starts_at))}</span>
          <bdi className="detail-range" dir="ltr">
            {formatRange(a.starts_at, a.ends_at)}
          </bdi>
        </dd>
        <dt>{t('calendar.provider')}</dt>
        <dd>{a.provider.display_name ?? '—'}</dd>
        <dt>{t('calendar.detail.status')}</dt>
        <dd>{status}</dd>
      </dl>
    </aside>
  );
}
