import type { Appointment } from '@omni/api-contract';
import type { ActingRole } from '../calendar/api';
import { RescheduleDialog } from './RescheduleDialog';

export type MoveDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  appt: Appointment;
  /** A time to open on (an instant): the picker shows its week with it chosen when it is free (a drop on the grid). */
  initialStartsAt?: string | undefined;
  onMoved: (appt: Appointment) => void;
  /** Someone else changed the appointment first (VERSION_CONFLICT): reload what the owner shows (the calendar). */
  onConflict?: (() => void) | undefined;
  onClose: () => void;
};

/** Move an appointment to another time with the same provider and type. It re-reads the appointment on open. */
export function MoveDialog({ onMoved, ...rest }: MoveDialogProps) {
  return <RescheduleDialog mode="move" onDone={onMoved} {...rest} />;
}
