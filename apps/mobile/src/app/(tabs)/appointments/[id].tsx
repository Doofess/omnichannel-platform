import { useLocalSearchParams } from 'expo-router';
import { AppointmentDetail } from '../../../appointments/AppointmentDetail';

export default function AppointmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id ? <AppointmentDetail id={id} /> : null;
}
