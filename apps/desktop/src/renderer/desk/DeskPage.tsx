import type { StaffPowers } from '@omni/client-core/staff';
import { useEffect, useState } from 'react';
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
import { GREETING_ICON, greetingKey, msToNextGreeting, type GreetingKey } from './greeting';
import './desk.css';
import { TitleIcon } from '../ui/TitleIcon';

const RECHECK_MS = 60_000;

/** Desk Home (D238) for a receptionist or a manager: today at the branch, a booking shortcut, and the people waiting for approval. */
export function DeskPage({
  branchId,
  role,
  staff,
  displayName,
  ownStaffId,
  onOpenAppointment,
  onOpenTour,
}: {
  branchId: string;
  role: StaffRole;
  staff: StaffPowers;
  /** The signed-in staff member's name at this branch; none shows the greeting alone. */
  displayName: string | null;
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
  const [key, setKey] = useState<GreetingKey>(() => greetingKey(new Date()));
  // Wakes at the next change of greeting, and at least once a minute: a timer does not follow a PC that slept or a
  // night on which the clocks change, so the hour is read again soon after either.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        setKey(greetingKey(new Date()));
        arm();
      }, Math.min(msToNextGreeting(new Date()), RECHECK_MS));
    };
    arm();
    return () => clearTimeout(timer);
  }, []);
  const name = displayName?.trim() ?? '';
  return (
    <div className="desk">
      <h1 id="desk-title" className="desk-title page-title" data-testid="desk-title">
        <TitleIcon name={GREETING_ICON[key]} />
        {name ? t('greeting.named', { greeting: t(key), name }) : t(key)}
      </h1>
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
