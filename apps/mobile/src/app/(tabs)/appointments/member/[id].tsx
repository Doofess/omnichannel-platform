import { useLocalSearchParams } from 'expo-router';
import { MemberPage } from '../../../../members/MemberPage';

export default function MemberRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id ? <MemberPage id={id} /> : null;
}
