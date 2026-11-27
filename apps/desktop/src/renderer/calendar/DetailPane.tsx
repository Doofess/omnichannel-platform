import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Appointment } from '@omni/api-contract';
import type { ColourKey } from '@omni/booking-domain';
import { formatRange, localDate } from '@omni/client-core';
import type { RequestPowers } from '@omni/client-core/requests';
import { mayHandoff, type StaffPowers } from '@omni/client-core/staff';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useOpenMember } from '../app/openMember';
import { useLocale } from '../app/Providers';
import { CancelDialog } from '../appointments/CancelDialog';
import { ColourDialog } from '../appointments/ColourDialog';
import { DurationDialog } from '../appointments/DurationDialog';
import { HandoffDialog } from '../appointments/HandoffDialog';
import { MoveDialog } from '../appointments/MoveDialog';
import { preparedReminder, setAppointmentColour } from '../appointments/api';
import { useFreshAppointment } from '../appointments/useFreshAppointment';
import { useWhenLines } from '../appointments/useWhen';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { EditButton } from '../ui/EditButton';
import { WhatsAppButton } from '../ui/WhatsAppButton';
import { useFeedback } from '../ui/FeedbackDialog';
import type { ActingRole } from './api';
import { useDateText } from './dates';
import { parseDay } from '../members/standingText';

/** A member's name that opens their page on the Members section (D261). */
function MemberLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button type="button" className="detail-member" onClick={onOpen}>
      {name}
    </button>
  );
}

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
  staff,
  noChargeCancel,
  requestPowers,
  onClose,
  onChanged,
  onFresh,
}: {
  appt: Appointment;
  branchId: string;
  role: ActingRole;
  /** The acting role's staff powers: hand-off follows appointments.manage_workouts (D335). */
  staff: StaffPowers;
  /** The acting role may return a cancelled workout (`credits.cancel_no_charge`). */
  noChargeCancel?: boolean | undefined;
  /** The acting role's request powers; the cancel window offers to ask for the workout back where they allow it. */
  requestPowers?: RequestPowers | undefined;
  onClose: () => void;
  onChanged?: (changed?: Appointment) => void;
  /** The pane's latest re-read (null while there is none, and once it closes): the calendar drags only what it allows. */
  onFresh?: ((fresh: Appointment | null) => void) | undefined;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const openMember = useOpenMember();
  const { fresh, failure, reread } = useFreshAppointment(branchId, appt.id, role);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [actionFailure, setActionFailure] = useState<Failure | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [opened, setOpened] = useState(false);
  // The reminder is being prepared: its buttons wait, so one press cannot open WhatsApp twice.
  const [reminding, setReminding] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => heading.current?.focus(), [appt.id]);
  useEffect(() => {
    onFresh?.(fresh);
  }, [fresh, onFresh]);
  useEffect(() => () => onFresh?.(null), [onFresh]);

  const changed = (a?: Appointment) => {
    setDialog(null);
    void reread();
    onChanged?.(a);
  };
  // A finished write ends with the summary window (D238): what was done and when, from the appointment it returned.
  // A personal colour (D246) has none.
  const finished = (kind: 'moved' | 'handedOff' | 'duration' | 'cancelled') => (a: Appointment, requested = false) => {
    changed(a);
    const to = a.provider.display_name ?? '';
    if (kind === 'handedOff') success(t('feedback.handedOff', { name: to }), whenLines(a, { providerName: to }));
    else success(requested ? t('feedback.cancelledRequested') : t(`feedback.${kind}`), whenLines(a, kind === 'cancelled' ? {} : { provider: true }));
  };
  // Someone else changed it first: the dialog re-reads for itself; the pane and the calendar read again too.
  const conflict = () => {
    void reread();
    onChanged?.();
  };

  const allowed = fresh?.allowed_actions ?? [];
  const a = fresh ?? appt;
  const cancelled = a.status === 'cancelled';
  // Hand-off (D136): a trainer (own sessions) or a role with manage_workouts, a workout session (trainer provider), and move allowed. Never a receptionist.
  const handoff = mayHandoff(role, staff) && fresh?.provider.kind === 'trainer' && allowed.includes('move');

  // What "default" gives in the colour dialog: the colour shown now, unless the viewer's own pick is on this appointment;
  // then it is the colour the server says would show without that pick (`inherited`).
  const ownPick = fresh?.colour.source === 'appointment';
  const inherited: ColourKey | undefined = !fresh ? undefined : ownPick ? fresh.colour.inherited : fresh.colour.key;

  const remind = async (memberId?: string) => {
    if (reminding) return;
    setActionFailure(null);
    setChoosing(false);
    setReminding(true);
    const r = await preparedReminder(branchId, appt.id, role, { language: lang, ...(memberId ? { member_id: memberId } : {}) });
    if (!alive.current) return;
    setReminding(false);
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

  // What the phone's detail shows staff (D128, D151/D154, D532): where the workout came from (which session of the package),
  // the package's usage and expiry, an expired package, hours the appointment now falls outside of, the cancel reason and
  // the history tag. The package detail comes from the single read (`fresh`), never from the calendar row.
  const counselling = a.provider.kind === 'consultant';
  const creditOf = (credit: Appointment['credit']) => {
    if (!credit) return null;
    const detail = credit.package_detail;
    const line = credit.returned
      ? t(counselling ? 'appointments.credit.returnedCounselling' : 'appointments.credit.returned')
      : credit.source === 'manager_override'
        ? t(counselling ? 'appointments.credit.overrideCounselling' : 'appointments.credit.override')
        : !detail
          ? t('appointments.credit.package')
          : detail.free
            ? t('appointments.credit.free')
            : detail.count === 1
              ? t(counselling ? 'appointments.credit.singleCounselling' : 'appointments.credit.single')
              : t(counselling ? 'appointments.credit.packageNumberCounselling' : 'appointments.credit.packageNumber', { n: detail.number, count: detail.count });
    const usage =
      detail && !credit.returned && credit.source !== 'manager_override'
        ? detail.expires_on
          ? t('packages.row', { used: detail.used, count: detail.count, date: dateText.long(parseDay(detail.expires_on)) })
          : t('packages.rowNoExpiry', { used: detail.used, count: detail.count })
        : null;
    return { line, usage, expired: credit.package_expired_now === true };
  };
  // Until the single read answers there is no package block, so the calendar row's "from a package" never flashes
  // before the session number; only a failed read falls back to the row.
  const creditSource = fresh ?? (failure ? appt : null);
  const own = creditSource ? creditOf(creditSource.credit) : null;
  const partner = creditSource && a.partner_display_name ? creditOf(creditSource.partner_credit) : null;
  const creditBlock = (c: NonNullable<ReturnType<typeof creditOf>>, id: string, name: string | null) => (
    <div className="detail-credit-block">
      {name !== null ? <p className="detail-credit-name">{name}</p> : null}
      <p className="detail-credit" data-testid={id}>
        {c.line}
      </p>
      {c.usage ? (
        <p className="detail-credit-usage" data-testid={`${id}-usage`}>
          {c.usage}
        </p>
      ) : null}
      {c.expired ? (
        <p className="detail-note-warn">
          <span className="detail-warn-icon"><Icon name="warning" size={18} /></span>
          <span>{t('appointments.credit.expired')}</span>
        </p>
      ) : null}
    </div>
  );
  const couples = Boolean(a.partner_display_name);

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
        <dd>{a.member.display_name ? <MemberLink name={a.member.display_name} onOpen={() => openMember(a.member.id)} /> : '—'}</dd>
        {a.partner_display_name ? (
          <>
            <dt>{t('calendar.detail.partner')}</dt>
            <dd>
              {a.partner_member_id ? <MemberLink name={a.partner_display_name} onOpen={() => openMember(a.partner_member_id!)} /> : a.partner_display_name}
            </dd>
          </>
        ) : null}
        <dt>{t('calendar.detail.type')}</dt>
        <dd className="detail-type">
          <span>{typeName}</span>
          {fresh && !cancelled ? (
            <button
              type="button"
              className="detail-colour"
              data-testid="colour-open"
              aria-label={`${t('colour.row')}: ${t(`colour.name.${fresh.colour.key}`)}`}
              onClick={() => setDialog('colour')}
            >
              <span className="detail-colour-dot" style={{ '--swatch': `var(--palette-${fresh.colour.key})` } as CSSProperties} aria-hidden="true" />
            </button>
          ) : null}
        </dd>
        <dt>{t('calendar.detail.time')}</dt>
        <dd className="detail-time">
          <span className="detail-time-text">
            <span>{dateText.long(localDate(a.starts_at))}</span>
            <bdi className="detail-range" dir="ltr">
              {formatRange(a.starts_at, a.ends_at)}
            </bdi>
          </span>
          {allowed.includes('duration') ? <EditButton label={t('duration.action')} data-testid="duration-open" onClick={() => setDialog('duration')} /> : null}
        </dd>
        <dt>{t('calendar.provider')}</dt>
        <dd>{a.provider.display_name ?? '—'}</dd>
        <dt>{t('calendar.detail.status')}</dt>
        <dd>{status}</dd>
      </dl>
      {own ? (
        <div className="detail-credits">
          {creditBlock(own, 'detail-credit', couples ? (a.member.display_name ?? '') : null)}
          {couples && partner ? creditBlock(partner, 'detail-partner-credit', a.partner_display_name) : null}
        </div>
      ) : null}
      <ul className="detail-notes">
        {a.provider_access_off === true ? (
          <li className="detail-provider-off detail-note-warn" data-testid="detail-provider-off">
            <span className="detail-warn-icon"><Icon name="warning" size={18} /></span>
            <span>{t(a.provider.kind === 'consultant' ? 'appointments.providerAccessOffCancel' : 'appointments.providerAccessOff', { name: a.provider.display_name ?? '' })}</span>
          </li>
        ) : null}
        {a.outside_branch_hours ? (
          <li className="detail-note-warn">
            <span className="detail-warn-icon"><Icon name="warning" size={18} /></span>
            <span>{t('appointments.outsideHours')}</span>
          </li>
        ) : null}
        {a.cancel_reason ? <li>{t('appointments.reasonLine', { reason: a.cancel_reason })}</li> : null}
        {a.history ? <li>{t('appointments.historyTag')}</li> : null}
      </ul>
      {actionFailure ? <Banner tone="danger">{failureText(actionFailure)}</Banner> : null}
      {fresh ? (
        <div className="detail-actions" data-testid="detail-actions">
          {allowed.includes('prepared_reminder') ? (
            <WhatsAppButton disabled={reminding} onClick={() => (fresh.partner_member_id ? setChoosing(true) : void remind())}>
              {t('appointments.reminder')}
            </WhatsAppButton>
          ) : null}
          {allowed.includes('move') ? <Button onClick={() => setDialog('move')}>{t('appointments.moveAction')}</Button> : null}
          {handoff ? <Button onClick={() => setDialog('handoff')}>{t('handoff.action')}</Button> : null}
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
          <WhatsAppButton disabled={reminding} onClick={() => void remind(fresh.member.id)}>
            {fresh.member.display_name ?? ''}
          </WhatsAppButton>
          <WhatsAppButton disabled={reminding} onClick={() => void remind(fresh.partner_member_id!)}>
            {fresh.partner_display_name ?? ''}
          </WhatsAppButton>
        </div>
      ) : null}
      {opened ? (
        <p className="appt-note" role="status">
          {t('appointments.reminderOpened')}
        </p>
      ) : null}

      {fresh && dialog === 'move' ? <MoveDialog open branchId={branchId} role={role} appt={fresh} onMoved={finished('moved')} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'handoff' ? <HandoffDialog open branchId={branchId} role={role} appt={fresh} onDone={finished('handedOff')} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'duration' ? <DurationDialog open branchId={branchId} role={role} appt={fresh} onDone={finished('duration')} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'cancel' ? <CancelDialog open branchId={branchId} role={role} appt={fresh} noChargeCancel={noChargeCancel} requestPowers={requestPowers} onDone={finished('cancelled')} onConflict={conflict} onClose={close} /> : null}
      {fresh && dialog === 'colour' ? <ColourDialog open current={fresh.colour} inherited={inherited} onPick={(k) => void pickColour(k)} onClose={close} /> : null}
    </aside>
  );
}
