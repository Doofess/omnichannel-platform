import type { BranchInfo, Certificate, StaffCard } from '@omni/api-contract';
import type { ActingRole } from './api';

/** What a button on the Branch section asks for. Each later task renders its kinds in `BranchDialogs`. */
export type BranchAction =
  | { kind: 'editInfo' }
  | { kind: 'editLocation' }
  | { kind: 'editGallery' }
  | { kind: 'editCard'; staffId: string }
  | { kind: 'manageVisibility'; staffId: string }
  | { kind: 'certificate'; staffId: string; certificate: Certificate };

export type BranchDialogsProps = {
  action: BranchAction | null;
  branchId: string;
  role: ActingRole;
  /** The branch page and the open card as the page last read them (null while loading). */
  info: BranchInfo | null;
  card: StaffCard | null;
  /** Re-read the branch page, the team list or the open card: call after a write and after a VERSION_CONFLICT. */
  reload: { branch: () => void; team: () => void; card: () => void };
  close: () => void;
};

/**
 * The seam for the Branch section's dialogs (D257), as `MemberDialogs` is for members. `BranchPage` keeps which
 * action is open and renders this. Task 9 renders `certificate`; Task 10 `editCard` and `manageVisibility`; Task 11
 * `editInfo`, `editLocation` and `editGallery`. A write that finishes closes the dialog and reloads what it changed.
 */
export function BranchDialogs(_props: BranchDialogsProps) {
  return null;
}
