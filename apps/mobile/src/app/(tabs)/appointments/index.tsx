import { useLocalSearchParams } from 'expo-router';
import MemberAppointments from '../../../appointments/MemberAppointments';
import { StaffCalendar } from '../../../appointments/StaffCalendar';
import { useActingRole } from '../../../session/SessionProvider';

/** The member screen for the member role, the staff timeline for every staff role (ruling 1). */
export default function AppointmentsTab() {
  const { role } = useActingRole();
  const { day } = useLocalSearchParams<{ day?: string }>();
  if (role === null) return null;
  if (role === 'member') return <MemberAppointments />;
  return <StaffCalendar day={day} />;
}
