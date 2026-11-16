import type { StaffPowers } from '@omni/client-core/staff';
import { useState } from 'react';
import type { Appointment, Tour } from '@omni/api-contract';
import type { StaffRole } from '../app/actingRole';
import { useLocale } from '../app/Providers';
import { BookDialog } from '../appointments/BookDialog';
import { useWhenLines } from '../appointments/useWhen';
import { TourDialog } from '../tours/TourDialog';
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
  onOpenTour,
}: {
  branchId: string;
  role: StaffRole;
  staff: StaffPowers;
  ownStaffId?: string | undefined;
  onOpenAppointment: (a: Appointment) => void;
  /** A tour of today's list, or the one just booked here: the owner opens the calendar on it. */
  onOpenTour?: ((tour: Tour) => void) | undefined;
}) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const [booking, setBooking] = useState(false);
  const [newTour, setNewTour] = useState(false);
  const [refresh, setRefresh] = useState(0);
  return (
    <div className="desk">
      <div className="desk-col">
        <DeskToday branchId={branchId} role={role} refresh={refresh} onOpen={onOpenAppointment} seesTours={staff.seesTours} onOpenTour={onOpenTour} />
        <div className="desk-shortcuts">
          <Button variant="primary" icon="add" onClick={() => setBooking(true)}>
            {t('appointments.bookTitle')}
          </Button>
          {staff.booksOwnTours || staff.booksAnyTour ? (
            <Button variant="primary" icon="add" onClick={() => setNewTour(true)}>
              {t('tours.new')}
            </Button>
          ) : null}
        </div>
      </div>
      <DeskApprovals branchId={branchId} role={role} />
      {newTour ? (
        <TourDialog
          branchId={branchId}
          role={role}
          staff={staff}
          ownStaffId={ownStaffId}
          onDone={(x) => {
            setNewTour(false);
            setRefresh((n) => n + 1);
            onOpenTour?.(x);
          }}
          onClose={() => setNewTour(false)}
        />
      ) : null}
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
