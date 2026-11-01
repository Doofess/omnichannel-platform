import { useLocalSearchParams } from 'expo-router';
import { CalendarScreen } from '../../../calendar/CalendarScreen';
import { useActingRole } from '../../../session/SessionProvider';

/** The calendar for every role: day, week, month or list (ruling 7). `day` selects a date, such as the one just booked. */
export default function AppointmentsTab() {
  const { role } = useActingRole();
  const { day } = useLocalSearchParams<{ day?: string }>();
  if (role === null) return null;
  return <CalendarScreen day={day} />;
}
