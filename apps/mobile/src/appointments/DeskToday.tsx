import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { AppointmentRow } from './AppointmentRow';
import { apptKeys } from './queries';
import { dayRange, todayLocal } from './time';

const BOOK = '/(tabs)/appointments/book';
const MEMBERS = '/(tabs)/appointments/members';

/** Desk Home: today's confirmed branch appointments (all providers), then the shortcut buttons. */
export function DeskToday() {
  const { t } = useLocale();
  const errorText = useErrorText();
  const api = useApi();
  const router = useRouter();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const range = dayRange(todayLocal());
  const today = useQuery({
    queryKey: apptKeys.range(branchId, role, null, range.from, range.to),
    enabled: role !== null,
    queryFn: () => api.calendar(branchId, role!, range),
    staleTime: 60_000,
  });
  return (
    <>
      <Text variant="title">{t('home.today')}</Text>
      {today.isError ? <Banner kind="error" message={errorText(today.error)} /> : null}
      {today.data?.length === 0 ? <Text variant="muted">{t('home.todayEmpty')}</Text> : null}
      {today.data?.map((a) => (
        <AppointmentRow
          key={a.id}
          appt={a}
          viewer="staff"
          showProvider
          onPress={() => router.push(`/(tabs)/appointments/${a.id}`, { withAnchor: true })}
        />
      ))}
      <Button title={t('appointments.bookTitle')} onPress={() => router.push(BOOK)} testID="home-book" />
      <Button title={t('members.title')} variant="secondary" onPress={() => router.push(MEMBERS)} testID="home-members" />
    </>
  );
}
