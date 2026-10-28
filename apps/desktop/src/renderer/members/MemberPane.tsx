import { useEffect, useRef, useState } from 'react';
import type { Member, StandingSeries } from '@omni/api-contract';
import type { Appointment } from '@omni/api-contract';
import { formatRange, localDate } from '@omni/client-core';
import { errorMessage, formFor, type StringKey } from '@omni/strings';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { BookDialog } from '../appointments/BookDialog';
import { useWhenLines } from '../appointments/useWhen';
import { useDateText } from '../calendar/dates';
import { useFeedback } from '../ui/FeedbackDialog';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import type { StaffRole } from '../app/actingRole';
import { MemberDialogs, type MemberAction } from './MemberDialogs';
import { useMember, useStanding, useUpcoming } from './useMember';

type Kind = 'personal' | 'couples' | 'counselling';
const KINDS: readonly Kind[] = ['personal', 'couples', 'counselling'];
const SKIPS_SHOWN = 5;
// Two skip reasons are standing-time-only codes with no entry in the API error table.
const OWN_SKIP_COPY = ['MEMBER_OVERLAP', 'TYPE_DISABLED'];

/** `YYYY-MM-DD` to a civil date; noon UTC is the same date in Asia/Jerusalem all year. */
const parseDay = (iso: string) => localDate(`${iso}T12:00:00Z`);

/**
 * A member's page (phone `MemberPage`), in the phone's order: profile, packages, trainer and consultant, partner, and
 * standing times. Each section shows the buttons the phone shows the acting role; a button only sets the open action,
 * and `MemberDialogs` (the seam for the write dialogs) renders what it asks for.
 */
export function MemberPane({
  branchId,
  role,
  ownStaffId,
  memberId,
  onOpenMember,
  onOpenAppointment,
}: {
  branchId: string;
  role: StaffRole;
  ownStaffId?: string | null | undefined;
  memberId: string;
  onOpenMember: (memberId: string) => void;
  /** Opens an appointment in the calendar. */
  onOpenAppointment?: ((appt: Appointment) => void) | undefined;
}) {
  const { t, tAbout, lang } = useLocale();
  const dates = useDateText();
  const failureText = useFailureText();
  const { member, packages, failure, reload } = useMember(branchId, memberId, role);
  const standing = useStanding(branchId, role, ownStaffId, member);
  const upcoming = useUpcoming(branchId, memberId, role, member);
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const [booking, setBooking] = useState(false);
  const [action, setAction] = useState<MemberAction | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [member?.id]);

  if (!member) {
    return (
      <article className="mp" data-testid="member-pane" aria-busy={!failure}>
        {failure ? (
          <>
            <Banner tone="danger">{failureText(failure)}</Banner>
            <Button onClick={reload}>{t('common.retry')}</Button>
          </>
        ) : (
          <Spinner />
        )}
      </article>
    );
  }

  const canReassign = role === 'consultant' || role === 'manager';
  const canSeeConsultant = role === 'receptionist' || canReassign;
  const trainer = member.assigned_trainer;
  const consultant = member.assigned_consultant;
  const request = member.open_couple_request;
  const credits = { personal: member.credit, couples: member.couples_credit, counselling: member.counselling_credit };
  const shown = KINDS.filter((k) => credits[k] !== null);
  const canAdd = (k: Kind) => (k === 'counselling' ? role !== 'trainer' : k === 'personal' && canReassign);
  const ask = (a: MemberAction) => () => setAction(a);

  const skipText = (code: string | undefined) => {
    if (code && OWN_SKIP_COPY.includes(code)) return tAbout(member.form_of_address, `standing.skip.${code}` as StringKey);
    try {
      const text = errorMessage((code ?? 'UNKNOWN') as Parameters<typeof errorMessage>[0], { lang, form: formFor(null) });
      if (typeof text === 'string' && text.length > 0) return text;
    } catch {
      // A code this build has no copy for falls through to the generic message.
    }
    return t('common.unexpectedError');
  };
  const formKey = { masculine: 'account.form.masculine', feminine: 'account.form.feminine', prefer_not_to_say: 'account.form.preferNotToSay' } as const;
  const form = member.form_of_address ? formKey[member.form_of_address as keyof typeof formKey] : undefined;

  const slotText = (sl: StandingSeries['slots'][number]) =>
    `${t(`appointments.weekdayShort.${sl.weekday}` as StringKey)} ${sl.local_time} · ${t('standing.slotMinutes', { n: sl.duration_minutes })}`;

  const mine = (standing.series ?? []).filter((s) => s.member_id === member.id || s.partner_member_id === member.id);
  const ordered = [...mine.filter((s) => s.state === 'active'), ...mine.filter((s) => s.state !== 'active')];

  const side = (name: string, answered: boolean, formOf: string | null) =>
    t('partner.sideState', { name, state: tAbout(formOf, answered ? 'partner.answered' : 'partner.waiting') });

  return (
    <article className="mp" data-testid="member-pane">
      <header className="mp-head">
        <h2 className="mp-name" tabIndex={-1} ref={heading}>
          {member.display_name}
        </h2>
        {!member.active ? <span className="ml-tag">{t('appointments.memberInactive')}</span> : null}
      </header>
      {failure ? (
        <Banner tone="danger">
          {failureText(failure)} <Button variant="quiet" onClick={reload}>{t('common.retry')}</Button>
        </Banner>
      ) : null}

      <section className="mp-section" data-testid="section-state">
        <p className="mp-line">
          <bdi dir="ltr">{member.phone_e164}</bdi>
        </p>
        {form ? (
          <p className="mp-line">
            {t('account.form.label')}: {t(form)}
          </p>
        ) : null}
        {member.membership_expires_on ? <p className="mp-line">{t('member.expires', { date: dates.long(parseDay(member.membership_expires_on)) })}</p> : null}
      </section>

      {shown.length > 0 ? (
        <section className="mp-section" data-testid="section-credit">
          {shown.map((k) => {
            const credit = credits[k]!;
            const rows = (packages ?? []).filter((p) => p.kind === k);
            return (
              <div key={k} className="mp-block" data-testid={`package-block-${k}`}>
                <h3 className="mp-title">{t(`package.kind.${k}`)}</h3>
                <p className="mp-line">{t('packages.left', { n: credit.available })}</p>
                {credit.expired_unused > 0 ? <p className="appt-note">{t('packages.expiredUnused', { n: credit.expired_unused })}</p> : null}
                {packages && rows.length === 0 ? <p className="appt-note">{t('packages.empty')}</p> : null}
                {rows.map((p) => (
                  <div key={p.id} className="mp-row" data-testid={`package-row-${p.id}`}>
                    <span>
                      {p.expires_on
                        ? t('packages.row', { used: p.used, count: p.count, date: dates.long(parseDay(p.expires_on)) })
                        : t('packages.rowNoExpiry', { used: p.used, count: p.count })}
                    </span>
                    {p.expired_now ? <span className="mp-expired">{t('packages.expiredTag')}</span> : null}
                    {role === 'manager' && p.expires_on ? (
                      <Button onClick={ask({ kind: 'extendExpiry', pkg: p })}>{t('packages.extend')}</Button>
                    ) : null}
                  </div>
                ))}
                {canAdd(k) ? <Button onClick={ask({ kind: 'addPackage', packageKind: k })}>{t('packages.add')}</Button> : null}
              </div>
            );
          })}
        </section>
      ) : null}

      <section className="mp-section" data-testid="section-trainer">
        <p className="mp-line">{trainer ? t('member.trainer', { name: trainer.display_name }) : t('member.noTrainer')}</p>
        {canReassign ? <Button onClick={ask({ kind: 'reassign' })}>{t('reassign.action')}</Button> : null}
        {canSeeConsultant ? (
          <>
            <p className="mp-line" data-testid="member-consultant">
              {consultant ? t('member.consultant', { name: consultant.display_name }) : t('member.noConsultant')}
            </p>
            <Button onClick={ask({ kind: 'consultant' })}>{t('consultant.action')}</Button>
          </>
        ) : null}
      </section>

      <section className="mp-section" data-testid="section-partner">
        {member.partner ? (
          <p className="mp-line">
            <button type="button" className="mp-link" onClick={() => onOpenMember(member.partner!.member_id)}>
              {t('member.partner', { name: member.partner.display_name })}
            </button>
          </p>
        ) : request ? (
          <div className="mp-block" data-testid="partner-request">
            <h3 className="mp-title">{t('partner.pending')}</h3>
            <p className="mp-line">{side(member.display_name, Boolean(request.this_answer), member.form_of_address)}</p>
            <p className="mp-line">{side(request.other_display_name, Boolean(request.other_answer), request.other_form_of_address)}</p>
            <p className="appt-note">{t('partner.expiresOn', { date: dates.long(localDate(request.expires_at)) })}</p>
            {(role === 'receptionist' || role === 'manager') &&
              [
                { id: member.id, name: member.display_name, answered: Boolean(request.this_answer) },
                { id: request.other_member_id, name: request.other_display_name, answered: Boolean(request.other_answer) },
              ]
                .filter((s) => !s.answered)
                .map((s) => (
                  <div key={s.id} className="mp-row">
                    <Button onClick={ask({ kind: 'deskAnswer', request, memberId: s.id, answer: 'confirm' })}>{t('partner.deskConfirm', { name: s.name })}</Button>
                    <Button onClick={ask({ kind: 'deskAnswer', request, memberId: s.id, answer: 'decline' })}>{t('partner.deskDecline', { name: s.name })}</Button>
                  </div>
                ))}
            {canReassign ? (
              <Button variant="danger" onClick={ask({ kind: 'withdrawRequest', request })}>
                {t('partner.withdraw')}
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="appt-note">{t('member.noPartner')}</p>
        )}
        {canReassign && !member.partner && !request && trainer ? <Button onClick={ask({ kind: 'linkPartner' })}>{t('partner.link')}</Button> : null}
        {canReassign && !member.partner && !request && !trainer ? <p className="appt-note">{t('partner.needTrainer')}</p> : null}
        {canReassign && member.partner ? <Button onClick={ask({ kind: 'unlink' })}>{t('unlink.action')}</Button> : null}
      </section>

      {standing.allowed ? (
        <section className="mp-section" data-testid="section-standing">
          <h3 className="mp-title">{t('standing.title')}</h3>
          {standing.failure ? <Banner tone="danger">{failureText(standing.failure)}</Banner> : null}
          {standing.series && ordered.length === 0 ? <p className="appt-note">{t('standing.none')}</p> : null}
          {ordered.map((s) => {
            const active = s.state === 'active';
            const skipped = (s.occurrences ?? []).filter((o) => o.outcome === 'skipped').slice(0, SKIPS_SHOWN);
            return (
              <div key={s.id} className="mp-block" data-testid={`series-${s.id}`}>
                {!active ? <p className="mp-line mp-stopped">{t('standing.stopped')}</p> : null}
                {s.slots.map((sl) => (
                  <p key={sl.id} className="mp-line">
                    <bdi>{slotText(sl)}</bdi>
                  </p>
                ))}
                {skipped.map((o) => (
                  <p key={`${o.local_date}-${o.local_time}`} className="appt-note">
                    {t('standing.skipped', { date: dates.long(parseDay(o.local_date)), reason: skipText(o.reason) })}
                  </p>
                ))}
                {active ? (
                  <div className="mp-row">
                    <Button onClick={ask({ kind: 'editSeries', series: s })}>{t('standing.edit')}</Button>
                    <Button variant="danger" onClick={ask({ kind: 'stopSeries', series: s })}>
                      {t('standing.stop')}
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
          {member.bookable ? <Button onClick={ask({ kind: 'addStanding' })}>{t('standing.add')}</Button> : null}
        </section>
      ) : null}

      <section className="mp-section" data-testid="section-upcoming">
        <h3 className="mp-title">{t('member.upcoming')}</h3>
        {upcoming.failure ? <Banner tone="danger">{failureText(upcoming.failure)}</Banner> : null}
        {upcoming.rows && upcoming.rows.length === 0 ? <p className="appt-note">{t('appointments.empty.upcoming')}</p> : null}
        {(upcoming.rows ?? []).map((a) => (
          <button key={a.id} type="button" className="mp-appt" onClick={() => onOpenAppointment?.(a)}>
            <span>{dates.day(localDate(a.starts_at))}</span>
            <bdi dir="ltr">{formatRange(a.starts_at, a.ends_at)}</bdi>
            <span className="mp-appt-meta">
              {[lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he, a.provider.display_name].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </section>

      {member.bookable && (role !== 'trainer' || ownStaffId === trainer?.staff_id) ? (
        <div className="mp-section">
          <Button variant="primary" onClick={() => setBooking(true)}>
            {t('appointments.bookTitle')}
          </Button>
        </div>
      ) : null}
      {booking ? (
        <BookDialog
          open
          branchId={branchId}
          role={role}
          ownStaffId={ownStaffId ?? undefined}
          member={member}
          onBooked={(a) => {
            setBooking(false);
            success(t('feedback.booked'), whenLines(a, { provider: true }));
            reload();
          }}
          onClose={() => setBooking(false)}
        />
      ) : null}

      <MemberDialogs
        action={action}
        branchId={branchId}
        role={role}
        member={member}
        profileId={standing.profileId}
        reload={reload}
        close={() => setAction(null)}
      />
    </article>
  );
}
