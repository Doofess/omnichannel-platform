import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Appointment } from '@omni/api-contract';
import type { ColourKey } from '@omni/booking-domain';
import { formatRange, localDate } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { CancelDialog } from '../appointments/CancelDialog';
import { ColourDialog } from '../appointments/ColourDialog';
import { DurationDialog } from '../appointments/DurationDialog';
import { HandoffDialog } from '../appointments/HandoffDialog';
import { MoveDialog } from '../appointments/MoveDialog';
import { fetchMyColours, preparedReminder, setAppointmentColour } from '../appointments/api';
import { useFreshAppointment } from '../appointments/useFreshAppointment';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import type { ActingRole } from './api';
import { useDateText } from './dates';

type DialogName = 'move' | 'handoff' | 'duration' | 'cancel' | 'colour';

/**
 * Details of one appointment and the actions on it. It opens at once from the calendar's row and then re-reads the
 * appointment, so a stale list never decides what staff see: a failed re-read shows a banner and keeps the row's data,
 * and the actions come only from the re-read's `allowed_actions` (none before it answers). After a write the pane
 * re-reads and `onChanged` tells the calendar to reload; the changed appointment comes with it when there is one.
 */
export function DetailPane({
  appt,
  branchId,
  role,
  onClose,
  onChanged,
}: {
  appt: Appointment;
  branchId: string;
  role: ActingRole;
  onClose: () => void;
  onChanged?: (changed?: Appointment) => void;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const { fresh, failure, reread } = useFreshAppointment(branchId, appt.id, role);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [actionFailure, setActionFailure] = useState<Failure | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [typeColour, setTypeColour] = useState<ColourKey | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => heading.current?.focus(), [appt.id]);

  const changed = (a?: Appointment) => {
    setDialog(null);
    void reread();
    onChanged?.(a);
  };
  // Someone else changed it first: the dialog re-reads for itself; the pane and the calendar read again too.
  const conflict = () => {
    void reread();
    onChanged?.();
  };

  const allowed = fresh?.allowed_actions ?? [];
  const a = fresh ?? appt;
  const cancelled = a.status === 'cancelled';
  // Hand-off (D136): a trainer or manager, a workout session (trainer provider), and move allowed. Never a receptionist.
  const handoff = (role === 'trainer' || role === 'manager') && fresh?.provider.kind === 'trainer' && allowed.includes('move');

  // What "default" gives in the colour dialog: the colour shown now, unless the viewer's own pick is on this appointment;
  // then it is the type colour (or kind default), read from the viewer's type colours as the phone does.
  const ownPick = fresh?.colour.source === 'appointment';
  const typeId = fresh?.type.id;
  useEffect(() => {
    if (dialog !== 'colour' || !ownPick) return;
    let live = true;
    void fetchMyColours().then((r) => {
      if (live && r.ok) setTypeColour(r.data.types?.find((x) => x.appointment_type_id === typeId)?.colour.key);
    });
    return () => {
      live = false;
    };
  }, [dialog, ownPick, typeId]);
  const inherited: ColourKey | undefined = !fresh ? undefined : ownPick ? typeColour : fresh.colour.key;

  const remind = async (memberId?: string) => {
    setActionFailure(null);
    setChoosing(false);
    const r = await preparedReminder(branchId, appt.id, role, { language: lang, ...(memberId ? { member_id: memberId } : {}) });
    if (!alive.current) return;
    if (!r.ok) {
      setActionFailure(failureOf(r));
      return;
    }
    // Opens a wa.me chat only (main refuses any other address). Nothing is sent from here.
    window.open(r.data.whatsapp_url);
    setOpened(true);
  };

  // A personal colour (D246) applies at once; the calendar reads it again.
  const pickColour = async (key: ColourKey | null) => {
    setDialog(null);
    setActionFailure(null);
    const r = await setAppointmentColour(appt.id, key);
    if (!alive.current) return;
    setActionFailure(failureOf(r));
    changed();
  };

  const typeName = lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he;
  const status = cancelled ? t('appointments.cancelled') : t('calendar.status.confirmed');
  const close = () => setDialog(null);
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
      {actionFailure ? <Banner tone="danger">{failureText(actionFailure)}</Banner> : null}
      {fresh && !cancelled ? (
        <button type="button" className="detail-colour" data-testid="colour-open" onClick={() => setDialog('colour')}>
          <span className="detail-colour-dot" style={{ '--swatch': `var(--palette-${fresh.colour.key})` } as CSSProperties} aria-hidden="true" />
          <span>{t('colour.row')}</span>
          <span className="detail-colour-name">{t(`colour.name.${fresh.colour.key}`)}</span>
        </button>
      ) : null}
      {fresh ? (
        <div className="detail-actions" data-testid="detail-actions">
          {allowed.includes('prepared_reminder') ? (
            <Button onClick={() => (fresh.partner_member_id ? setChoosing(true) : void remind())}>{t('appointments.reminder')}</Button>
          ) : null}
          {allowed.includes('move') ? <Button onClick={() => setDialog('move')}>{t('appointments.moveAction')}</Button> : null}
          {handoff ? <Button onClick={() => setDialog('handoff')}>{t('handoff.action')}</Button> : null}
          {allowed.includes('duration') ? <Button onClick={() => setDialog('duration')}>{t('duration.action')}</Button> : null}
          {allowed.includes('cancel') ? (
            <Button variant="danger" onClick={() => setDialog('cancel')}>
              {t('appointments.cancelAction')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {choosing && fresh?.partner_member_id ? (
        <div className="detail-choose">
          <p className="appt-note">{t('appointments.reminderWho')}</p>
          <Button onClick={() => void remind(fresh.member.id)}>{fresh.member.display_name ?? ''}</Button>
          <Button onClick={() => void remind(fresh.partner_member_id!)}>{fresh.partner_display_name ?? ''}</Button>
        </div>
      ) : null}
      {opened ? (
        <p className="appt-note" role="status">
          {t('appointments.reminderOpened')}
        </p>
      ) : null}

      {fresh && dialog === 'move' ? <MoveDialog open branchId={branchId} role={role} appt={fresh} onMoved={changed} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'handoff' ? <HandoffDialog open branchId={branchId} role={role} appt={fresh} onDone={changed} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'duration' ? <DurationDialog open branchId={branchId} role={role} appt={fresh} onDone={changed} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'cancel' ? <CancelDialog open branchId={branchId} role={role} appt={fresh} onDone={changed} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'colour' ? <ColourDialog open current={fresh.colour} inherited={inherited} onPick={(k) => void pickColour(k)} onClose={close} /> : null}
    </aside>
  );
}
