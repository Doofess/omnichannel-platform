import { useCallback, useEffect, useRef, useState } from 'react';
import type { Tour } from '@omni/api-contract';
import { formatPhone, formatRange, localDate } from '@omni/client-core';
import type { StaffPowers } from '@omni/client-core/staff';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { WhatsAppButton } from '../ui/WhatsAppButton';
import { CancelTourDialog } from './CancelTourDialog';
import { GuestDialog } from './GuestDialog';
import { TourDialog } from './TourDialog';
import { fetchTour, markTour, preparedTourWhatsapp } from './api';
import './tours.css';

type DialogName = 'move' | 'cancel' | 'guest';

/** The tour's own re-read: the row it opened from stands in until the answer, and the actions come only from the answer. */
function useFreshTour(branchId: string, id: string, role: ActingRole) {
  const [fresh, setFresh] = useState<Tour | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);
  const reread = useCallback(async () => {
    const n = ++seq.current;
    const r = await fetchTour(branchId, id, role);
    if (n !== seq.current) return;
    setFailure(failureOf(r));
    if (r.ok && r.data) setFresh(r.data);
  }, [branchId, id, role]);
  useEffect(() => {
    void reread();
    return () => void ++seq.current;
  }, [reread]);
  return { fresh, failure, reread };
}

/**
 * Details of one tour and the actions on it (D396-D404). It opens at once from the calendar's block and then re-reads
 * the tour; every action comes from the re-read's `allowed_actions`. An erased guest (D398) shows "Contact details
 * erased" and keeps the marks, with no WhatsApp or correction. `onChanged` tells the owner to reload after a write.
 */
export function TourDetail({
  tour,
  branchId,
  role,
  staff,
  ownStaffId,
  onClose,
  onChanged,
}: {
  tour: Tour;
  branchId: string;
  role: ActingRole;
  staff: StaffPowers;
  ownStaffId?: string | undefined;
  onClose: () => void;
  onChanged?: (changed?: Tour) => void;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const { fresh, failure, reread } = useFreshTour(branchId, tour.id, role);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [actionFailure, setActionFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => heading.current?.focus(), [tour.id]);

  const a = fresh ?? tour;
  const allowed = fresh?.allowed_actions ?? [];
  const cancelled = a.status === 'cancelled';
  const close = () => setDialog(null);
  const changed = (t2?: Tour) => {
    setDialog(null);
    void reread();
    onChanged?.(t2);
  };
  const conflict = () => {
    void reread();
    onChanged?.();
  };

  // Marks (D401): came is yes, no or not marked; joined is set by staff here. One write at a time.
  const mark = async (body: { attended?: boolean | null; joined?: boolean }) => {
    if (busy || !fresh) return;
    setBusy(true);
    setActionFailure(null);
    const r = await markTour(branchId, tour.id, { ...body, expected_version: fresh.version }, role, { idempotencyKey: crypto.randomUUID() });
    if (!alive.current) return;
    setBusy(false);
    setActionFailure(failureOf(r));
    if (r.ok) changed(r.data);
    else if ('problem' in r && r.problem.code === 'VERSION_CONFLICT') conflict();
  };

  // The prepared message opens a wa.me chat (main refuses any other address); nothing is sent from here.
  const whatsapp = async (language: 'he' | 'en') => {
    if (busy) return;
    setBusy(true);
    setActionFailure(null);
    setOpened(false);
    const r = await preparedTourWhatsapp(branchId, tour.id, role, { language });
    if (!alive.current) return;
    setBusy(false);
    if (!r.ok) {
      setActionFailure(failureOf(r));
      return;
    }
    window.open(r.data.whatsapp_url);
    setOpened(true);
  };

  const attendance = a.attended === true ? t('tours.attendance.came') : a.attended === false ? t('tours.attendance.didnt') : t('tours.attendance.unmarked');
  const joined = a.joined ? t('tours.joined.yes') : t('tours.joined.no');
  const canMark = allowed.includes('mark') && !cancelled;

  return (
    <aside className="detail tour-detail" data-testid="tour-detail" aria-labelledby="tour-detail-title" lang={lang}>
      <div className="detail-head">
        <h3 id="tour-detail-title" className="detail-title" tabIndex={-1} ref={heading}>
          <span className="tour-tag">{t('tours.label')}</span>
        </h3>
        <Button variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <dl className="detail-list">
        <dt>{t('tours.guestName')}</dt>
        <dd dir="auto">{a.guest ? a.guest.name : t('tours.erased')}</dd>
        {a.guest ? (
          <>
            <dt>{t('tours.guestPhone')}</dt>
            <dd>
              <bdi dir="ltr">{formatPhone(a.guest.phone_e164)}</bdi>
            </dd>
          </>
        ) : null}
        <dt>{t('calendar.detail.time')}</dt>
        <dd>
          <span>{dateText.long(localDate(a.starts_at))}</span>
          <bdi className="detail-range" dir="ltr">
            {formatRange(a.starts_at, a.ends_at)}
          </bdi>
        </dd>
        <dt>{t('tours.giver')}</dt>
        <dd>{a.giver_name}</dd>
        <dt>{t('calendar.detail.status')}</dt>
        <dd>{cancelled ? t('appointments.cancelled') : t('calendar.status.confirmed')}</dd>
        <dt>{t('tours.attendance')}</dt>
        <dd>{attendance}</dd>
        <dt>{t('tours.joined')}</dt>
        <dd>
          {joined}
          {a.joined && a.joined_source === 'auto' ? <span className="tour-auto">{t('tours.joined.auto')}</span> : null}
        </dd>
      </dl>
      <ul className="detail-notes">
        {a.outside_branch_hours ? <li className="detail-note-warn">{t('appointments.outsideHours')}</li> : null}
        {cancelled && a.cancel_reason ? <li>{t(`tours.reason.${a.cancel_reason}` as 'tours.reason.other')}</li> : null}
        {cancelled && a.cancel_note ? <li dir="auto">{a.cancel_note}</li> : null}
      </ul>
      {actionFailure ? <Banner tone="danger">{failureText(actionFailure)}</Banner> : null}
      {canMark ? (
        <div className="tour-marks" data-testid="tour-marks">
          <div className="tour-markrow" role="group" aria-label={t('tours.attendance')}>
            {(
              [
                [true, 'tours.attendance.came'],
                [false, 'tours.attendance.didnt'],
                [null, 'tours.attendance.unmarked'],
              ] as const
            ).map(([value, key]) => (
              <Button key={key} aria-pressed={a.attended === value} disabled={busy} onClick={() => void mark({ attended: value })}>
                {t(key)}
              </Button>
            ))}
          </div>
          <Button aria-pressed={a.joined} disabled={busy} onClick={() => void mark({ joined: !a.joined })}>
            {t('tours.joined.yes')}
          </Button>
        </div>
      ) : null}
      {fresh ? (
        <div className="detail-actions" data-testid="detail-actions">
          {allowed.includes('prepared_whatsapp') && !cancelled ? (
            // The buttons say only "Message in Hebrew/English" beside the logo; the group's name says where it goes, as
            // the phone's "WhatsApp" label above the same two buttons does.
            <div className="detail-actions" role="group" aria-label={t('tours.whatsapp')}>
              <WhatsAppButton disabled={busy} onClick={() => void whatsapp('he')}>
                {t('tours.whatsappHe')}
              </WhatsAppButton>
              <WhatsAppButton disabled={busy} onClick={() => void whatsapp('en')}>
                {t('tours.whatsappEn')}
              </WhatsAppButton>
            </div>
          ) : null}
          {allowed.includes('edit_guest') ? <Button onClick={() => setDialog('guest')}>{t('tours.correct')}</Button> : null}
          {allowed.includes('move') ? <Button onClick={() => setDialog('move')}>{t('tours.move')}</Button> : null}
          {allowed.includes('cancel') ? (
            <Button variant="danger" onClick={() => setDialog('cancel')}>
              {t('tours.cancel')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {opened ? (
        <p className="appt-note" role="status">
          {t('appointments.reminderOpened')}
        </p>
      ) : null}

      {fresh && dialog === 'move' ? (
        <TourDialog branchId={branchId} role={role} staff={staff} ownStaffId={ownStaffId} tour={fresh} onDone={changed} onConflict={conflict} onClose={close} />
      ) : null}
      {fresh && dialog === 'cancel' ? <CancelTourDialog branchId={branchId} role={role} tour={fresh} onDone={changed} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'guest' ? <GuestDialog branchId={branchId} role={role} tour={fresh} onDone={changed} onConflict={conflict} onClose={close} /> : null}
    </aside>
  );
}
