import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { DayHeading } from '../calendar/DayHeading';
import { groupByDay, groupSpan } from '../calendar/group';
import { useObservances } from '../calendar/useObservances';
import { AppointmentRow } from './AppointmentRow';
import { useAppointmentList, type ListView } from './queries';

/** The list for one view, in the order the server sent it, split into sections by local day. */
export function AppointmentList({
  view,
  viewer,
  providerId,
}: {
  view: ListView;
  viewer: 'member' | 'staff';
  /** Staff read one provider's list. */
  providerId?: string | null;
}) {
  const router = useRouter();
  const { t } = useLocale();
  const errorText = useErrorText();
  const list = useAppointmentList(view, providerId);
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const sections = groupByDay(rows);
  const span = groupSpan(sections);
  const { byDay } = useObservances(span?.from ?? '', span?.to ?? '', span !== null);
  return (
    <View style={styles.list}>
      {list.isError ? <Banner kind="error" message={errorText(list.error)} /> : null}
      {list.isSuccess && rows.length === 0 ? <Text variant="muted">{t(`appointments.empty.${view}`)}</Text> : null}
      {sections.map((s) => (
        <View key={s.day.toString()} style={styles.section}>
          <DayHeading day={s.day} observances={byDay.get(s.day.toString())} />
          {s.items.map((a) => (
            <AppointmentRow key={a.id} appt={a} viewer={viewer} onPress={() => router.push(`/appointments/${a.id}`)} />
          ))}
        </View>
      ))}
      {list.hasNextPage ? (
        <Button
          title={t('appointments.loadMore')}
          variant="secondary"
          loading={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="appt-load-more"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 16 },
  section: { gap: 8 },
});
