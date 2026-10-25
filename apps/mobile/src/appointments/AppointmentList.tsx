import type { Appointment } from '@omni/api-contract';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { AppointmentRow } from './AppointmentRow';
import { useAppointmentList, type ListView } from './queries';
import { formatDayHeader, localDate } from './time';

type Section = { key: string; header: string; items: Appointment[] };

/** The list for one view, in the order the server sent it, split into sections by local day. */
export function AppointmentList({ view, viewer }: { view: ListView; viewer: 'member' | 'staff' }) {
  const router = useRouter();
  const { t, lang } = useLocale();
  const errorText = useErrorText();
  const list = useAppointmentList(view);
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const sections: Section[] = [];
  for (const a of rows) {
    const d = localDate(a.starts_at);
    const key = d.toString();
    const last = sections[sections.length - 1];
    if (last && last.key === key) last.items.push(a);
    else sections.push({ key, header: formatDayHeader(d, lang), items: [a] });
  }
  return (
    <View style={styles.list}>
      {list.isError ? <Banner kind="error" message={errorText(list.error)} /> : null}
      {list.isSuccess && rows.length === 0 ? <Text variant="muted">{t(`appointments.empty.${view}`)}</Text> : null}
      {sections.map((s) => (
        <View key={s.key} style={styles.section}>
          <Text testID={`day-header-${s.key}`} style={styles.header}>
            {s.header}
          </Text>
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
  header: { fontWeight: '700' },
});
