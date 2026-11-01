import { useLocalSearchParams } from 'expo-router';
import { BookingForm } from '../../../appointments/BookingForm';

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;

/** Staff booking. The timeline sends `providerId`, `typeId` and `startsAt` when it opens from a gap; the member page sends `memberId`. */
export default function BookScreen() {
  const p = useLocalSearchParams<{ providerId?: string; typeId?: string; startsAt?: string; memberId?: string }>();
  return (
    <BookingForm
      providerId={one(p.providerId)}
      typeId={one(p.typeId)}
      startsAt={one(p.startsAt)}
      memberId={one(p.memberId)}
    />
  );
}
