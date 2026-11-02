import { useEffect } from 'react';
import type { Member, Package, StandingSeries } from '@omni/api-contract';
import { useLocale } from '../app/Providers';
import { useFeedback } from '../ui/FeedbackDialog';
import { ConsultantDialog } from '../appointments/ConsultantDialog';
import { AddPackageDialog } from './AddPackageDialog';
import { RequestDialog } from './CoupleRequestRow';
import { SeriesDialog, StopSeriesDialog } from './SeriesDialog';
import { ExtendExpiryDialog } from './ExtendExpiryDialog';
import { LinkPartnerDialog } from './LinkPartnerDialog';
import { ReassignDialog } from './ReassignDialog';
import { UnlinkDialog } from './UnlinkDialog';
import type { ActingRole } from './api';
import { useProviders } from './useMember';

type Request = NonNullable<Member['open_couple_request']>;

/** What a button on the member page asks for. Each later dialog handles its own kinds in `MemberDialogs`. */
export type MemberAction =
  | { kind: 'addPackage'; packageKind: 'personal' | 'couples' | 'counselling' }
  | { kind: 'extendExpiry'; pkg: Package }
  | { kind: 'reassign' }
  | { kind: 'consultant' }
  | { kind: 'linkPartner' }
  | { kind: 'unlink' }
  | { kind: 'withdrawRequest'; request: Request }
  | { kind: 'deskAnswer'; request: Request; memberId: string; answer: 'confirm' | 'decline' }
  | { kind: 'addStanding' }
  | { kind: 'editSeries'; series: StandingSeries }
  | { kind: 'stopSeries'; series: StandingSeries };

export type MemberDialogsProps = {
  action: MemberAction | null;
  branchId: string;
  role: ActingRole;
  /** The acting role may cancel a workout without charge; without it a series' cancel of booked sessions needs a reason (D311). */
  noChargeCancel?: boolean | undefined;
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
  close: () => void;
};

/**
 * The seam for the member page's write dialogs (D257). `MemberPane` keeps which action is open and renders this; each
 * task renders its dialog for its kinds here. A write that finishes closes the dialog, reloads the page and ends with
 * the summary window (D238); a VERSION_CONFLICT only reloads, so the dialog stays with its input.
 */
export function MemberDialogs({ action, branchId, role, noChargeCancel, member, profileId, standingSeries, standingFresh, packages, reload, close }: MemberDialogsProps) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const finish = (title: string, lines?: string[]) => {
    close();
    reload();
    success(title, lines);
  };
  // The role checks repeat the page's: trainer reassignment and couple changes are for consultants and managers.
  const mayReassign = role === 'consultant' || role === 'manager';
  // Defence in depth: the page offers a personal package to consultants and managers only (a receptionist adds counselling).
  const mayAdd =
    action?.kind === 'addPackage' &&
    (action.packageKind === 'counselling' ? role !== 'trainer' : role === 'consultant' || role === 'manager');
  // Standing times are for a manager and the member's own trainer (D188); `profileId` is only set for them.
  const mayStand = profileId !== null && (role === 'manager' || role === 'trainer');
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
  const standingProps = {
    branchId,
    role,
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
        kind={action?.kind === 'addPackage' ? action.packageKind : 'personal'}
        onConflict={reload}
        onDone={() => {
          close();
          reload();
          success(t('feedback.packageAdded'));
        }}
        onClose={close}
      />
      {action?.kind === 'extendExpiry' && role === 'manager' && livePkg ? (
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
      {action?.kind === 'consultant' && role !== 'trainer' ? (
        <ConsultantAction
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={(m) => finish(t('feedback.consultantChanged', { name: m.assigned_consultant?.display_name ?? '' }))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'linkPartner' && mayReassign ? (
        <LinkPartnerDialog
          branchId={branchId}
          role={role}
          member={member}
          onDone={() => finish(t('feedback.linkRequested'), [t('partner.window')])}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'unlink' && mayReassign ? (
        <UnlinkDialog
          branchId={branchId}
          role={role}
          member={member}
          onConflict={reload}
          onDone={() => finish(t('feedback.unlinked'))}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'withdrawRequest' || action?.kind === 'deskAnswer' ? (
        <RequestDialog
          branchId={branchId}
          role={role}
          member={member}
          // The request as the page has it now, so a press after a VERSION_CONFLICT sends the new version.
          request={member.open_couple_request?.id === action.request.id ? member.open_couple_request : action.request}
          desk={action.kind === 'deskAnswer' ? { memberId: action.memberId, answer: action.answer } : undefined}
          onConflict={reload}
          onDone={() => finish(t(action.kind === 'deskAnswer' ? 'feedback.deskAnswered' : 'feedback.linkWithdrawn'))}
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
