import type { StaffPowers } from '@omni/client-core/staff';
import { useState } from 'react';
import type { Appointment } from '@omni/api-contract';
import type { StaffRole } from '../app/actingRole';
import { useLocale } from '../app/Providers';
import { BookDialog } from '../appointments/BookDialog';
import { useWhenLines } from '../appointments/useWhen';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/FeedbackDialog';
import { DeskApprovals } from './DeskApprovals';
import { DeskToday } from './DeskToday';
import './desk.css';

/** Desk Home (D238) for a receptionist or a manager: today at the branch, a booking shortcut, and the people waiting for approval. */
export function DeskPage({
  branchId,
  role,
  staff,
  ownStaffId,
  onOpenAppointment,
}: {
  branchId: string;
  role: StaffRole;
  staff: StaffPowers;
  ownStaffId?: string | undefined;
  onOpenAppointment: (a: Appointment) => void;
}) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const [booking, setBooking] = useState(false);
  const [refresh, setRefresh] = useState(0);
  return (
    <div className="desk">
      <div className="desk-col">
        <DeskToday branchId={branchId} role={role} refresh={refresh} onOpen={onOpenAppointment} />
        <div className="desk-shortcuts">
          <Button variant="primary" onClick={() => setBooking(true)}>
            {t('appointments.bookTitle')}
          </Button>
        </div>
      </div>
      <DeskApprovals branchId={branchId} role={role} />
      {booking ? (
        <BookDialog
          open
          branchId={branchId}
          role={role}
          staff={staff}
          ownStaffId={ownStaffId}
          onBooked={(a) => {
            setBooking(false);
            success(t('feedback.booked'), whenLines(a, { provider: true }));
            setRefresh((n) => n + 1);
          }}
          onClose={() => setBooking(false)}
        />
      ) : null}
    </div>
  );
}
