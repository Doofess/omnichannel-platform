import type { Appointment } from '@omni/api-contract';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { ColourBar } from './ColourBar';
import { look } from './colour';
import { formatRange } from './time';

/** One appointment: a leading colour bar, the time range, the type, the other party, and words for state. */
export function AppointmentRow({
  appt,
  viewer,
  onPress,
  showProvider = false,
}: {
  appt: Appointment;
  viewer: 'member' | 'staff';
  onPress: () => void;
  /** Staff list of several providers: also name the provider. */
  showProvider?: boolean;
}) {
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const typeName = lang === 'en' ? (appt.type.name_en ?? appt.type.name_he) : appt.type.name_he;
  const who =
    viewer === 'member'
      ? (appt.provider.display_name ?? '')
      : [appt.member.display_name, appt.partner_display_name].filter(Boolean).join(' + ');
  const { cancelled, fill, bar } = look(colors, appt);
  return (
    <Pressable
      testID={`appt-row-${appt.id}`}
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.row, { backgroundColor: fill, borderColor: colors.border }]}
    >
      <ColourBar testID={`appt-bar-${appt.id}`} color={bar} cancelled={cancelled} />
      <View style={styles.body}>
        <Text style={styles.time}>
          <Ltr>{formatRange(appt.starts_at, appt.ends_at)}</Ltr>
        </Text>
        <Text testID={`appt-title-${appt.id}`} style={cancelled ? styles.struck : undefined}>
          {typeName}
        </Text>
        {who ? <Text variant="muted">{who}</Text> : null}
        {showProvider && viewer === 'staff' && appt.provider.display_name ? (
          <Text variant="muted">{appt.provider.display_name}</Text>
        ) : null}
        {cancelled || appt.history ? (
          <View style={styles.tags}>
            {cancelled ? <Text style={styles.tag}>{t('appointments.cancelled')}</Text> : null}
            {appt.history ? <Text style={styles.tag}>{t('appointments.historyTag')}</Text> : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, overflow: 'hidden', minHeight: 64 },
  struck: { textDecorationLine: 'line-through' },
  body: { flex: 1, padding: 12, gap: 2 },
  time: { fontWeight: '700' },
  tags: { flexDirection: 'row', gap: 8 },
  tag: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
});
