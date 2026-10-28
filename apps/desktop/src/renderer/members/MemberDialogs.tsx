import type { Member, Package, StandingSeries } from '@omni/api-contract';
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
 * The seam for the member page's write dialogs (D257). `MemberPane` keeps which action is open and renders this; the
 * package, reassign/couples and standing-time tasks each render their dialog for their kinds here. No dialog yet.
 */
export function MemberDialogs(_props: MemberDialogsProps) {
  return null;
}
