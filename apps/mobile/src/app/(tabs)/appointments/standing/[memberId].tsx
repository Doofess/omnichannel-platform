import { useLocalSearchParams } from 'expo-router';
import { SeriesForm } from '../../../../members/SeriesForm';

/** Adds a standing weekly time for a member, or edits one with `?seriesId=` (ruling 7). */
export default function StandingRoute() {
  const { memberId, seriesId } = useLocalSearchParams<{ memberId: string; seriesId?: string }>();
  return memberId ? <SeriesForm memberId={memberId} seriesId={seriesId} /> : null;
}
