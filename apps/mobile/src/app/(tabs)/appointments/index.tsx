import MemberAppointments from '../../../appointments/MemberAppointments';
import { useActingRole } from '../../../session/SessionProvider';
import { Screen } from '../../../ui/Screen';
import { Text } from '../../../ui/Text';

/** The member screen for the member role, the staff timeline for every staff role (ruling 1). */
export default function AppointmentsTab() {
  const { role } = useActingRole();
  if (role === null) return null;
  if (role === 'member') return <MemberAppointments />;
  // Replaced by StaffCalendar in Task 6.
  return (
    <Screen>
      <Text testID="staff-calendar-pending">{role}</Text>
    </Screen>
  );
}
