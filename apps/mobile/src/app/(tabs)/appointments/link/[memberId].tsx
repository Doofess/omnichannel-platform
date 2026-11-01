import { useLocalSearchParams } from 'expo-router';
import { LinkPartner } from '../../../../members/LinkPartner';

/** Picks the partner to link a member with (ruling 4). */
export default function LinkRoute() {
  const { memberId } = useLocalSearchParams<{ memberId: string }>();
  return memberId ? <LinkPartner memberId={memberId} /> : null;
}
