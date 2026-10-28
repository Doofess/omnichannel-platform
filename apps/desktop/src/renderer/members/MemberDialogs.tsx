import type { Member, Package, StandingSeries } from '@omni/api-contract';
import { useLocale } from '../app/Providers';
import { useFeedback } from '../ui/FeedbackDialog';
import { AddPackageDialog } from './AddPackageDialog';
import { ExtendExpiryDialog } from './ExtendExpiryDialog';
import type { ActingRole } from './api';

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
  member: Member;
  /** The standing series' trainer profile, when the viewer may manage standing times. */
  profileId: string | null;
  /** Re-reads the member and the page's lists: call it after a write and after a VERSION_CONFLICT. */
  reload: () => void;
  close: () => void;
};

/**
 * The seam for the member page's write dialogs (D257). `MemberPane` keeps which action is open and renders this; each
 * task renders its dialog for its kinds here. A write that finishes closes the dialog, reloads the page and ends with
 * the summary window (D238); a VERSION_CONFLICT only reloads, so the dialog stays with its input.
 */
export function MemberDialogs({ action, branchId, role, member, reload, close }: MemberDialogsProps) {
  const { t } = useLocale();
  const { success } = useFeedback();
  // Defence in depth: the page offers a personal package to consultants and managers only (a receptionist adds counselling).
  const mayAdd =
    action?.kind === 'addPackage' &&
    (action.packageKind === 'counselling' ? role !== 'trainer' : role === 'consultant' || role === 'manager');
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
      {action?.kind === 'extendExpiry' && role === 'manager' ? (
        <ExtendExpiryDialog
          open
          branchId={branchId}
          role={role}
          memberId={member.id}
          pkg={action.pkg}
          onConflict={reload}
          onDone={() => {
            close();
            reload();
            success(t('feedback.expiryExtended'));
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}
