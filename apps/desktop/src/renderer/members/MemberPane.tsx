import type { StaffPowers } from '@omni/client-core/staff';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Appointment, Member } from '@omni/api-contract';
import { formatPhone, formatRange, localDate } from '@omni/client-core';
import type { Gender } from '@omni/client-core/details';
import type { RequestPowers } from '@omni/client-core/requests';
import type { SalesPowers } from '@omni/client-core/sales';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { NewAppointmentDialog } from '../appointments/NewAppointmentDialog';
import { useWhenLines } from '../appointments/useWhen';
import { useDateText } from '../calendar/dates';
import { useFeedback } from '../ui/FeedbackDialog';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import { GENDER_KEY } from '../ui/GenderBirthFields';
import { Spinner } from '../ui/Spinner';
import type { StaffRole } from '../app/actingRole';
import { MemberDialogs, type MemberAction } from './MemberDialogs';
import { PurchasesSummary } from './PurchasesSummary';
import { StandingSection } from './StandingSection';
import { parseDay } from './standingText';
import { useMember, useStanding, useUpcoming } from './useMember';

type Kind = 'personal' | 'couples' | 'counselling';
const KINDS: readonly Kind[] = ['personal', 'couples', 'counselling'];

/**
 * A member's page (phone `MemberPage`), in the phone's order: profile, packages, trainer and consultant, partner, and
 * standing times. Each section shows the buttons the phone shows the acting role; a button only sets the open action,
 * and `MemberDialogs` (the seam for the write dialogs) renders what it asks for.
 */
export function MemberPane({
  branchId,
  role,
  staff,
  ownStaffId,
  memberId,
  noChargeCancel,
  mayCouples,
  maySell,
  powers,
  sales,
  onOpenMember,
  onOpenAppointment,
  onMember,
  onWrite,
}: {
  branchId: string;
  role: StaffRole;
  /** The acting role's staff powers (D335), for the booking dialog. */
  staff: StaffPowers;
  ownStaffId?: string | null | undefined;
  memberId: string;
  /** The acting role may cancel a workout without charge; passed to the standing-time dialogs (D311). */
  noChargeCancel?: boolean | undefined;
  /** The acting role has `members.couples` (link, unlink, the couples chip) / `packages.sell` (a personal package), from /me role_permissions (D323). */
  mayCouples?: boolean | undefined;
  maySell?: boolean | undefined;
  /** The acting role's request powers: a free-workout button to give (`giveFree`) or to ask (`requestFree`). */
  powers?: RequestPowers | undefined;
  /** The acting role's sales powers: with `seesHistory` the page shows the member's purchase totals and history (D329). */
  sales?: SalesPowers | undefined;
  onOpenMember: (memberId: string) => void;
  /** Opens an appointment in the calendar. */
  onOpenAppointment?: ((appt: Appointment) => void) | undefined;
  /** Every read of the member (first read and each reload after a write) is reported, so the list beside it can follow. */
  onMember?: ((member: Member) => void) | undefined;
  /** Called after a membership write (activity, expiry, client number); the list beside the page reads again. */
  onWrite?: (() => void) | undefined;
}) {
  const { t, tAbout, lang } = useLocale();
  const dates = useDateText();
  const failureText = useFailureText();
  const { member, packages, failure, reload } = useMember(branchId, memberId, role);
  useEffect(() => {
    if (member) onMember?.(member);
  }, [member, onMember]);
  const standing = useStanding(branchId, role, ownStaffId, member, staff);
  const upcoming = useUpcoming(branchId, memberId, role, member);
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const [booking, setBooking] = useState(false);
  const [action, setAction] = useState<MemberAction | null>(null);
  const [colourFailure, setColourFailure] = useState<Failure | null>(null);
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

  const canReassign = staff.reassignsTrainer;
  const canSeeConsultant = staff.handlesConsultants;
  const trainer = member.assigned_trainer;
  const consultant = member.assigned_consultant;
  const credits = { personal: member.credit, couples: member.couples_credit, counselling: member.counselling_credit };
  const shown = KINDS.filter((k) => credits[k] !== null);
  const canAdd = (k: Kind) => (k === 'counselling' ? staff.sellsCounselling : k === 'personal' && maySell === true);
  const ask = (a: MemberAction) => () => setAction(a);
  // Names (L16): `members.edit_names`; a trainer only for their own trainees (the server answers NOT_FOUND otherwise).
  const canEditNames = staff.editsNames && (role !== 'trainer' || (ownStaffId != null && trainer?.staff_id === ownStaffId));

  // Gender and age come with every member a staff viewer can see; the birth date and email only for the D467 reach. The pane
  // shows what the document carries and never decides who may see it.
  const genderKey = member.gender ? GENDER_KEY[member.gender as Gender] : undefined;
  const emailLine = t('common.labelValue', { label: t('details.email'), value: '￼' }).split('￼');

  return (
    <article className="mp" data-testid="member-pane">
      <header className="mp-head">
        <h2 className="mp-name" tabIndex={-1} ref={heading}>
          {member.display_name}
        </h2>
        <span
          className={member.active ? 'mp-badge mp-badge-active' : 'mp-badge mp-badge-inactive'}
          data-testid={member.active ? 'member-active' : 'member-inactive'}
        >
          {tAbout(member.form_of_address, member.active ? 'member.badgeActive' : 'member.badgeInactive')}
        </span>
        {canEditNames ? (
          <span className="mp-edit">
            <EditButton label={t('details.edit')} data-testid="member-edit-names" onClick={ask({ kind: 'names' })} />
          </span>
        ) : null}
      </header>
      {failure ? (
        <Banner tone="danger">
          {failureText(failure)} <Button variant="quiet" onClick={reload}>{t('common.retry')}</Button>
        </Banner>
      ) : null}
      {colourFailure ? <Banner tone="danger">{failureText(colourFailure)}</Banner> : null}

      <section className="mp-section" data-testid="section-state">
        <p className="mp-line">
          <bdi dir="ltr">{formatPhone(member.phone_e164)}</bdi>
        </p>
        {genderKey ? (
          <p className="mp-line" data-testid="member-gender">
            {t('common.labelValue', { label: t('details.gender'), value: t(genderKey) })}
          </p>
        ) : null}
        {member.age != null ? (
          <p className="mp-line" data-testid="member-age">
            {t('memberCard.age', { n: member.age })}
          </p>
        ) : null}
        {member.birth_date ? (
          <p className="mp-line" data-testid="member-birth-date">
            {t('common.labelValue', { label: t('details.birthDate'), value: dates.long(parseDay(member.birth_date)) })}
          </p>
        ) : null}
        {member.email ? (
          <p className="mp-line" data-testid="member-email">
            {/* The pattern is split around the value so the address sits in an element: direction marks in the text would be copied with it. */}
            {emailLine[0]}
            <bdi dir="ltr">{member.email}</bdi>
            {emailLine[1] ?? ''}
          </p>
        ) : null}
        {member.membership_expires_on ? <p className="mp-line">{t('member.expires', { date: dates.long(parseDay(member.membership_expires_on)) })}</p> : null}
        {member.trainee_colour ? (
          <>
            <button type="button" className="mp-colour" data-testid="member-trainee-colour" onClick={ask({ kind: 'traineeColour' })}>
              {member.trainee_colour.key ? <span className="mp-colour-dot" style={{ '--swatch': `var(--palette-${member.trainee_colour.key})` } as CSSProperties} aria-hidden="true" /> : null}
              <span>{t('colour.traineeRow')}</span>
              <span className="mp-colour-name">{member.trainee_colour.key ? t(`colour.name.${member.trainee_colour.key}`) : t('colour.traineeDefault')}</span>
            </button>
            <p className="appt-note" data-testid="member-trainee-colour-hint">
              {t('colour.traineeHint')}
            </p>
          </>
        ) : null}
      </section>

      <section className="mp-section" data-testid="section-membership">
        {member.client_number ? (
          <p className="mp-line" data-testid="member-client-number">
            {t('memberAdmin.clientNumberLine', { number: member.client_number })}
          </p>
        ) : null}
        {staff.setsActivity || staff.editsClientNumber ? (
          <div className="mp-row">
            {staff.setsActivity ? (
              <Button data-testid={member.active ? 'membership-deactivate' : 'membership-activate'} onClick={ask({ kind: 'activity' })}>
                {t(member.active ? 'memberAdmin.deactivate' : 'memberAdmin.activate')}
              </Button>
            ) : null}
            {staff.setsActivity ? (
              <Button data-testid="membership-expiry" onClick={ask({ kind: 'membershipExpiry' })}>
                {t('memberAdmin.expiry')}
              </Button>
            ) : null}
            {staff.editsClientNumber ? (
              <Button data-testid="membership-client-number" onClick={ask({ kind: 'clientNumber' })}>
                {t('memberAdmin.fixClientNumber')}
              </Button>
            ) : null}
          </div>
        ) : null}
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
                    {staff.extendsExpiry && p.expires_on ? (
                      <Button onClick={ask({ kind: 'extendExpiry', pkg: p })}>{t('packages.extend')}</Button>
                    ) : null}
                  </div>
                ))}
                {canAdd(k) ? <Button icon="add" onClick={ask({ kind: 'addPackage', packageKind: k })}>{t('packages.add')}</Button> : null}
              </div>
            );
          })}
        </section>
      ) : null}

      {sales?.seesHistory ? <PurchasesSummary branchId={branchId} role={role} memberId={member.id} powers={sales} /> : null}

      <section className="mp-section" data-testid="section-trainer">
        <div className="mp-first">
          <p className="mp-line" data-testid="member-trainer">{trainer ? t('member.trainer', { name: trainer.display_name }) : t('member.noTrainer')}</p>
          {canReassign ? <EditButton label={t('reassign.action')} data-testid="reassign-open" onClick={ask({ kind: 'reassign' })} /> : null}
        </div>
        {canSeeConsultant ? (
          <>
            <div className="mp-first">
              <p className="mp-line" data-testid="member-consultant">
                {consultant ? t('member.consultant', { name: consultant.display_name }) : t('member.noConsultant')}
              </p>
              <EditButton label={t('consultant.action')} data-testid="consultant-open" onClick={ask({ kind: 'consultant' })} />
            </div>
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
        ) : (
          <p className="appt-note">{t('member.noPartner')}</p>
        )}
        {member.partner && member.couple_id && member.couple_colour ? (
          <>
            <button type="button" className="mp-colour" data-testid="member-couple-colour" onClick={ask({ kind: 'coupleColour' })}>
              {member.couple_colour.key ? <span className="mp-colour-dot" style={{ '--swatch': `var(--palette-${member.couple_colour.key})` } as CSSProperties} aria-hidden="true" /> : null}
              <span>{t('colour.coupleRow')}</span>
              <span className="mp-colour-name">{member.couple_colour.key ? t(`colour.name.${member.couple_colour.key}`) : t('colour.traineeDefault')}</span>
            </button>
            <p className="appt-note" data-testid="member-couple-colour-hint">
              {t('colour.traineeHint')}
            </p>
          </>
        ) : null}
        {mayCouples && !member.partner && trainer && member.bookable ? <Button onClick={ask({ kind: 'linkPartner' })}>{t('partner.link')}</Button> : null}
        {mayCouples && !member.partner && !trainer ? <p className="appt-note">{t('partner.needTrainer')}</p> : null}
        {mayCouples && member.partner ? <Button onClick={ask({ kind: 'unlink' })}>{t('unlink.action')}</Button> : null}
      </section>

      {powers?.giveFree || powers?.requestFree ? (
        <section className="mp-section" data-testid="section-free">
          <Button onClick={ask({ kind: 'freeWorkout' })}>{t(powers.giveFree ? 'free.give' : 'free.ask')}</Button>
        </section>
      ) : null}

      <StandingSection member={member} standing={standing} onAsk={setAction} />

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
            {t('appointments.bookAction')}
          </Button>
        </div>
      ) : null}
      {booking ? (
        <NewAppointmentDialog
          branchId={branchId}
          role={role}
          staff={staff}
          ownStaffId={ownStaffId ?? undefined}
          member={member}
          onTourDone={() => {
            setBooking(false);
            reload();
          }}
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
        staff={staff}
        noChargeCancel={noChargeCancel}
        mayCouples={mayCouples}
        maySell={maySell}
        powers={powers}
        member={member}
        profileId={standing.profileId}
        standingSeries={standing.series}
        standingFresh={standing.fresh}
        packages={packages}
        reload={reload}
        onWrite={onWrite}
        onColourFailure={setColourFailure}
        close={() => setAction(null)}
      />
    </article>
  );
}
