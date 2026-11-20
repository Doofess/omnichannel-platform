import { QueryClientContext } from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState } from 'react';
import type { Member, Package, StandingSeries } from '@omni/api-contract';
import type { ColourKey } from '@omni/booking-domain';
import type { RequestPowers } from '@omni/client-core/requests';
import type { StaffPowers } from '@omni/client-core/staff';
import { failureOf, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useFeedback } from '../ui/FeedbackDialog';
import { ColourDialog } from '../appointments/ColourDialog';
import { ConsultantDialog } from '../appointments/ConsultantDialog';
import { ActivityDialog } from './ActivityDialog';
import { AddPackageDialog } from './AddPackageDialog';
import { ClientNumberDialog } from './ClientNumberDialog';
import { EditNamesDialog } from './EditNamesDialog';
import { MembershipExpiryDialog } from './MembershipExpiryDialog';
import { SeriesDialog, StopSeriesDialog } from './SeriesDialog';
import { ExtendExpiryDialog } from './ExtendExpiryDialog';
import { FreeWorkoutDialog } from './FreeWorkoutDialog';
import { LinkPartnerDialog } from './LinkPartnerDialog';
import { ReassignDialog } from './ReassignDialog';
import { UnlinkDialog } from './UnlinkDialog';
import { setCoupleColour, setMemberColour, type ActingRole } from './api';
import { useProviders } from './useMember';

/** What a button on the member page asks for. Each later dialog handles its own kinds in `MemberDialogs`. */
export type MemberAction =
  | { kind: 'addPackage'; packageKind: 'personal' | 'couples' | 'counselling' }
  | { kind: 'extendExpiry'; pkg: Package }
  | { kind: 'reassign' }
  | { kind: 'consultant' }
  | { kind: 'linkPartner' }
  | { kind: 'unlink' }
  | { kind: 'freeWorkout' }
  | { kind: 'activity' }
  | { kind: 'membershipExpiry' }
  | { kind: 'clientNumber' }
  | { kind: 'names' }
  | { kind: 'traineeColour' }
  | { kind: 'coupleColour' }
  | { kind: 'addStanding' }
  | { kind: 'editSeries'; series: StandingSeries }
  | { kind: 'stopSeries'; series: StandingSeries };

export type MemberDialogsProps = {
  action: MemberAction | null;
  branchId: string;
  role: ActingRole;
  /** The acting role's staff powers (D335): every gate here is a permission, not a role name. */
  staff: StaffPowers;
  /** The acting role may cancel a workout without charge; without it a series' cancel of booked sessions needs a reason (D311). */
  noChargeCancel?: boolean | undefined;
  /** The acting role has `members.couples`: it links and unlinks couples and may choose a couples sale (D323). */
  mayCouples?: boolean | undefined;
  /** The acting role has `packages.sell`: it may sell a personal or couples package. */
  maySell?: boolean | undefined;
  /** The acting role's request powers: `giveFree` gives a free workout, `requestFree` asks for one. */
  powers?: RequestPowers | undefined;
  member: Member;
  /** The standing series' trainer profile, when the viewer may manage standing times. */
  profileId: string | null;
  /** The trainer profile's series as the page last read them, and whether that read is the current one. */
  standingSeries: StandingSeries[] | null;
  standingFresh: boolean;
  /** The member's packages as the page last read them (null until the first read). */
  packages: Package[] | null;
  /** Re-reads the member and the page's lists: call it after a write and after a VERSION_CONFLICT. */
  reload: () => void;
  /** Called after a membership write (activity, expiry, client number), so the list beside the page reads again. */
  onWrite?: (() => void) | undefined;
  /** A colour save's outcome, null when it worked. The page shows the failure: a reload would clear one of its own. */
  onColourFailure?: ((failure: Failure | null) => void) | undefined;
  close: () => void;
};

/**
 * The seam for the member page's write dialogs (D257). `MemberPane` keeps which action is open and renders this; each
 * task renders its dialog for its kinds here. A write that finishes closes the dialog, reloads the page and ends with
 * the summary window (D238); a VERSION_CONFLICT only reloads, so the dialog stays with its input.
 */
export function MemberDialogs({ action, branchId, role, staff, noChargeCancel, mayCouples = false, maySell = false, powers, member, profileId, standingSeries, standingFresh, packages, reload, onWrite, onColourFailure, close }: MemberDialogsProps) {
  const { t } = useLocale();
  const { success } = useFeedback();
  // A sale or a free workout changes the purchase totals the page shows. The client is optional: a tree without one has no totals.
  const queryClient = useContext(QueryClientContext);
  const purchasesChanged = () => void queryClient?.invalidateQueries({ queryKey: ['purchases', branchId, member.id] });
  const finish = (title: string, lines?: string[]) => {
    close();
    reload();
    purchasesChanged();
    success(title, lines);
  };
  // The checks repeat the page's, all by permission (D335): trainer reassignment, counselling sales, expiry, consultants; couple changes and personal sales follow the role's permissions (D323).
  const mayReassign = staff.reassignsTrainer;
  // Defence in depth: the page offers a personal package to roles with `packages.sell` only (a receptionist adds counselling).
  const mayAdd = action?.kind === 'addPackage' && (action.packageKind === 'counselling' ? staff.sellsCounselling : maySell);
  // Standing times are for `standing.manage_any` and the member's own trainer (D188); `profileId` is only set for them.
  const mayStand = profileId !== null;
  // The series as the page has it now, so a press after a VERSION_CONFLICT sends the new version. One that is no longer
  // in the list (or no longer active) is gone: the dialog closes itself.
  const current = (s: StandingSeries): StandingSeries => (standingSeries ? (standingSeries.find((x) => x.id === s.id) ?? { ...s, state: 'stopped' }) : s);
  // The package as the page has it now, so a press after a VERSION_CONFLICT sends the new version. One that is no
  // longer in the list is gone: the dialog closes itself.
  const extendId = action?.kind === 'extendExpiry' ? action.pkg.id : null;
  const livePkg = action?.kind === 'extendExpiry' ? (packages ? packages.find((x) => x.id === extendId) : action.pkg) : undefined;
  const extendGone = extendId !== null && !livePkg;
  useEffect(() => {
    if (extendGone) close();
  }, [extendGone, close]);
  // The membership writes (activity, expiry, client number) are gated by permission; the member comes from the page's last read.
  const membershipDone = (title: string) => () => {
    close();
    reload();
    onWrite?.();
    success(title);
  };
  // A conflict reads the page and the list again: another manager's change may move the member out of a filtered list.
  const membershipConflict = () => {
    reload();
    onWrite?.();
  };
  // The trainer's own colours for this trainee and for the couple (D469) apply at once. A failure also reads the member
  // again, so a row for a couple unlinked meanwhile goes away.
  const [colourPending, setColourPending] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const pickColour = async (key: ColourKey | null) => {
    if (colourPending) return;
    setColourPending(true);
    onColourFailure?.(null);
    const r =
      action?.kind === 'coupleColour' && member.couple_id
        ? await setCoupleColour(branchId, member.couple_id, key, role)
        : await setMemberColour(branchId, member.id, key, role);
    if (!alive.current) return;
    setColourPending(false);
    close();
    reload();
    onColourFailure?.(failureOf(r));
  };
  const membershipProps = { open: true, branchId, role, member, onConflict: membershipConflict, onClose: close };
  const standingProps = {
    branchId,
    role,
    staff,
    noChargeCancel,
    member,
    profileId: profileId ?? '',
    fresh: standingFresh,
    onConflict: reload,
    onDone: (lines: string[]) => finish(t('standing.summary'), lines),
    onClose: close,
  };
  return (
    <>
      <AddPackageDialog
        open={action?.kind === 'addPackage' && mayAdd}
        branchId={branchId}
        role={role}
        member={member}
        mayCouples={mayCouples}
        kind={action?.kind === 'addPackage' ? action.packageKind : 'personal'}
        onConflict={reload}
        onDone={() => {
          close();
          reload();
          purchasesChanged();
          success(t('feedback.packageAdded'));
        }}
        onClose={close}
      />
      {action?.kind === 'extendExpiry' && staff.extendsExpiry && livePkg ? (
        <ExtendExpiryDialog
          open
          branchId={branchId}
          role={role}
          memberId={member.id}
          pkg={livePkg}
          onConflict={reload}
          onDone={() => {
            close();
            reload();
            success(t('feedback.expiryExtended'));
          }}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'reassign' && mayReassign ? (
        <ReassignDialog
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={(name) => finish(t('feedback.reassigned', { name }))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'consultant' && staff.handlesConsultants ? (
        <ConsultantAction
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={(m) => finish(t('feedback.consultantChanged', { name: m.assigned_consultant?.display_name ?? '' }))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'linkPartner' && mayCouples ? (
        <LinkPartnerDialog
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={(partner) => finish(t('feedback.linked', { a: member.display_name, b: partner.display_name }))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'unlink' && mayCouples ? (
        <UnlinkDialog
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={() => finish(t('feedback.unlinked'))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'freeWorkout' && (powers?.giveFree || powers?.requestFree) ? (
        <FreeWorkoutDialog
          branchId={branchId}
          role={role}
          member={member}
          mode={powers.giveFree ? 'give' : 'ask'}
          onConflict={reload}
          onDone={finish}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'activity' && staff.setsActivity ? (
        <ActivityDialog
          {...membershipProps}
          onDone={(answered) => membershipDone(t(answered.active ? 'feedback.membershipActivated' : 'feedback.membershipDeactivated'))()}
        />
      ) : null}
      {action?.kind === 'membershipExpiry' && staff.setsActivity ? (
        <MembershipExpiryDialog {...membershipProps} onDone={membershipDone(t('feedback.membershipExpiry'))} />
      ) : null}
      {action?.kind === 'clientNumber' && staff.editsClientNumber ? (
        <ClientNumberDialog {...membershipProps} onDone={membershipDone(t('feedback.clientNumber'))} />
      ) : null}
      {action?.kind === 'names' && staff.editsNames ? (
        <EditNamesDialog
          branchId={branchId}
          role={role}
          subject={{ kind: 'member', member }}
          onConflict={membershipConflict}
          onDone={membershipDone(t('feedback.names'))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'traineeColour' && member.trainee_colour ? (
        <ColourDialog
          open
          level="trainee"
          name={member.display_name}
          current={{ key: member.trainee_colour.key ?? 'graphite', source: member.trainee_colour.key ? 'trainee' : 'default' }}
          defaultLabel={t('colour.traineeDefault')}
          pending={colourPending}
          onPick={(k) => void pickColour(k)}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'coupleColour' && member.couple_colour && member.partner && member.couple_id ? (
        <ColourDialog
          open
          level="couple"
          name={member.display_name}
          partnerName={member.partner.display_name}
          current={{ key: member.couple_colour.key ?? 'graphite', source: member.couple_colour.key ? 'couple' : 'default' }}
          defaultLabel={t('colour.traineeDefault')}
          pending={colourPending}
          onPick={(k) => void pickColour(k)}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'addStanding' && mayStand && member.bookable ? <SeriesDialog mode="create" {...standingProps} /> : null}
      {action?.kind === 'editSeries' && mayStand ? <SeriesDialog mode="change" series={current(action.series)} {...standingProps} /> : null}
      {action?.kind === 'stopSeries' && mayStand ? <StopSeriesDialog series={current(action.series)} {...standingProps} /> : null}
    </>
  );
}

/** The consultant change reuses the calendar's dialog; it needs the branch's providers first. */
function ConsultantAction({
  branchId,
  role,
  member,
  onConflict,
  onDone,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  member: Member;
  onConflict: () => void;
  onDone: (member: Member) => void;
  onClose: () => void;
}) {
  const { providers } = useProviders(branchId, role);
  return <ConsultantDialog open branchId={branchId} role={role} member={member} providers={providers} onConflict={onConflict} onDone={onDone} onClose={onClose} />;
}
