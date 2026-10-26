import type { TeamMember } from '@omni/api-contract';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { space } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { MediaImage } from '../ui/MediaImage';
import { Text } from '../ui/Text';

const SIZE = 48;

/** The team, one row per member, sorted by name in the app language. */
export function TeamList({
  members,
  onOpen,
  onImageExpired,
}: {
  members: TeamMember[];
  onOpen: (staffId: string) => void;
  onImageExpired?: () => void;
}) {
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const sorted = useMemo(() => {
    const collator = new Intl.Collator(lang);
    return members.slice().sort((a, b) => collator.compare(a.display_name, b.display_name));
  }, [members, lang]);
  const roleWords = (m: TeamMember) =>
    m.roles
      .filter((r) => r === 'trainer' || r === 'consultant')
      .map((r) => t(r === 'trainer' ? 'team.role.trainer' : 'team.role.consultant'))
      .join(' · ');
  return (
    <View style={styles.list}>
      <Text variant="title">{t('team.title')}</Text>
      {sorted.length === 0 ? <Text variant="muted">{t('team.empty')}</Text> : null}
      {sorted.map((m) => (
        <Pressable
          key={m.staff_id}
          testID={`team-row-${m.staff_id}`}
          accessibilityRole="button"
          onPress={() => onOpen(m.staff_id)}
          style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <MediaImage
            media={m.photo}
            style={styles.photo}
            onExpired={onImageExpired}
            accessibilityLabel={m.display_name}
            fallbackName={m.display_name}
          />
          <View style={styles.texts}>
            <Text>{m.display_name}</Text>
            <Text variant="muted">{roleWords(m)}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.s },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: 64,
    borderWidth: 1,
    borderRadius: 12,
    padding: 8,
  },
  photo: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, overflow: 'hidden' },
  texts: { flexShrink: 1, gap: 2 },
});
