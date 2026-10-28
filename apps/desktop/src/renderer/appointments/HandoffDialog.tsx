import type { Appointment } from '@omni/api-contract';
import type { ActingRole } from '../calendar/api';
import { RescheduleDialog } from './RescheduleDialog';

export type HandoffDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  appt: Appointment;
  onDone: (appt: Appointment) => void;
  onConflict?: (() => void) | undefined;
  onClose: () => void;
};

/** Hand a workout session to another trainer (D136): the new trainer's published time, a reason and a confirmation. */
export function HandoffDialog(props: HandoffDialogProps) {
  return <RescheduleDialog mode="handoff" {...props} />;
}
