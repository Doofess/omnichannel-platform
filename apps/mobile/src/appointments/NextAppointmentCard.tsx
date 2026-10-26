import type { Appointment } from '@omni/api-contract';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { tint } from './AppointmentRow';
import { useDateText } from '../calendar/dates';
import { formatRange, localDate } from './time';

/** Home's next appointment: day, time, type and the other party. Opens the appointment. */
export function NextAppointmentCard({ appt }: { appt: Appointment }) {
  const router = useRouter();
  const { role } = useActingRole();
  const { t, lang } = useLocale();
  const dates = useDateText();
  const { colors } = useTheme();
  const typeName = lang === 'en' ? (appt.type.name_en ?? appt.type.name_he) : appt.type.name_he;
  const who =
    role === 'member'
      ? (appt.provider.display_name ?? '')
      : [appt.member.display_name, appt.partner_display_name].filter(Boolean).join(' + ');
  return (
    <Pressable
      testID="next-appointment"
      accessibilityRole="button"
      onPress={() => router.push(`/(tabs)/appointments/${appt.id}`, { withAnchor: true })}
      style={[styles.card, { backgroundColor: tint(appt.type.color, colors.surface), borderColor: colors.border }]}
    >
      <View style={[styles.bar, { backgroundColor: appt.type.color }]} />
      <View style={styles.body}>
        <Text variant="muted">{t('home.nextTitle')}</Text>
        <Text style={styles.strong}>{dates.day(localDate(appt.starts_at))}</Text>
        <Text style={styles.strong}>
          <Ltr>{formatRange(appt.starts_at, appt.ends_at)}</Ltr>
        </Text>
        <Text>{typeName}</Text>
        {who ? <Text variant="muted">{who}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, overflow: 'hidden', minHeight: 64 },
  bar: { width: 6 },
  body: { flex: 1, padding: 12, gap: 2 },
  strong: { fontWeight: '700' },
});
