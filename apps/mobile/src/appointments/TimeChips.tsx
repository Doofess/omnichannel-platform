import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { formatTime } from './time';

/** Start times as HH:MM chips (always left to right). With `showDraft`, a draft start also says "טיוטה". */
export function TimeChips({
  starts,
  selected,
  onSelect,
  showDraft,
}: {
  starts: { startsAt: string; state: string }[];
  selected?: string;
  onSelect: (startsAt: string) => void;
  showDraft: boolean;
}) {
  const { t } = useLocale();
  const { colors } = useTheme();
  return (
    <View style={styles.wrap}>
      {starts.map((s) => {
        const on = s.startsAt === selected;
        const draft = showDraft && s.state === 'draft';
        const fg = on ? colors.onAccent : colors.text;
        return (
          <Pressable
            key={s.startsAt}
            testID={`time-${s.startsAt}`}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onSelect(s.startsAt)}
            style={[
              styles.chip,
              on
                ? { backgroundColor: colors.accent, borderColor: colors.text }
                : { backgroundColor: colors.bg, borderColor: colors.border },
            ]}
          >
            <Text style={{ color: fg, fontWeight: on ? '700' : '400' }}>
              {on ? '✓ ' : ''}
              <Ltr>{formatTime(s.startsAt)}</Ltr>
            </Text>
            {draft ? <Text style={{ color: fg, fontSize: 12, lineHeight: 16 }}>{t('appointments.draftTag')}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
