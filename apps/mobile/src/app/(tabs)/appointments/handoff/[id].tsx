import { useLocalSearchParams } from 'expo-router';
import { HandoffScreen } from '../../../../appointments/HandoffForm';

/** Hands one workout session to another trainer (ruling 10). */
export default function HandoffRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id ? <HandoffScreen id={id} /> : null;
}
