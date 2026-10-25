import type { Certificate } from '@omni/api-contract';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { EyeOffIcon } from '../ui/BrandIcon';
import { MediaImage } from '../ui/MediaImage';
import { Text } from '../ui/Text';

/** A small "hidden" mark: the icon and the word, so the state is not carried by the icon alone. */
export function HiddenBadge() {
  const { t } = useLocale();
  const { colors } = useTheme();
  return (
    <View style={styles.badge} testID="hidden-badge">
      <EyeOffIcon color={colors.muted} />
      <Text variant="muted" style={styles.badgeText}>
        {t('card.hidden')}
      </Text>
    </View>
  );
}

/** Two square tiles per row: the preview picture with the title beneath. A tile opens the certificate viewer. */
export function CertificateTiles({
  staffId,
  items,
  showHidden,
  onImageExpired,
}: {
  staffId: string;
  items: Certificate[];
  showHidden: boolean;
  onImageExpired?: () => void;
}) {
  const { t } = useLocale();
  const { colors } = useTheme();
  const router = useRouter();
  if (items.length === 0) return null;
  return (
    <View style={styles.box}>
      <Text variant="title">{t('card.certificates')}</Text>
      <View style={styles.grid}>
        {items.map((c) => (
          <Pressable
            key={c.id}
            testID={`certificate-${c.id}`}
            accessibilityRole="button"
            accessibilityLabel={c.title}
            onPress={() => router.push(`/certificate/${staffId}/${c.id}`)}
            style={styles.tile}
          >
            <MediaImage
              media={c.preview}
              style={[styles.preview, { borderColor: colors.border }]}
              onExpired={onImageExpired}
              accessibilityLabel={c.title}
            />
            <Text numberOfLines={2}>{c.title}</Text>
            {showHidden && c.hidden ? <HiddenBadge /> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.s },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m },
  tile: { width: '47%', flexGrow: 1, gap: space.xs },
  preview: { width: '100%', aspectRatio: 1, borderRadius: radius.m, overflow: 'hidden', borderWidth: 1 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  badgeText: { fontSize: 14, lineHeight: 20 },
});
