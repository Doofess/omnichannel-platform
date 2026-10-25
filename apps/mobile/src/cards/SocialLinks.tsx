import type { SocialLink } from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { Linking, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { space } from '../theme/tokens';
import { BrandIcon } from '../ui/BrandIcon';
import { Card } from '../ui/Card';
import { Text } from '../ui/Text';

const KNOWN = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'website'];

/** One row per link: the logo and the platform name. A link opens in the system handler. */
export function SocialLinks({ links }: { links: SocialLink[] }) {
  const { t } = useLocale();
  if (links.length === 0) return null;
  return (
    <View style={styles.box}>
      <Text variant="title">{t('card.links')}</Text>
      {links.map((l) => (
        <Card
          key={l.platform}
          testID={`social-${l.platform}`}
          onPress={() => void Linking.openURL(l.url).catch(() => {})}
        >
          <View style={styles.row}>
            <BrandIcon platform={l.platform} size={24} />
            <Text>{KNOWN.includes(l.platform) ? t(`card.platform.${l.platform}` as StringKey) : l.platform}</Text>
          </View>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m },
});
