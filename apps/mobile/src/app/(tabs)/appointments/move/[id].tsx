import { useLocalSearchParams } from 'expo-router';
import { MoveScreen } from '../../../../appointments/MoveForm';

/** Moves one appointment to another time (ruling 9). */
export default function MoveRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id ? <MoveScreen id={id} /> : null;
}
