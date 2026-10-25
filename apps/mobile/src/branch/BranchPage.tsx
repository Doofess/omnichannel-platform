import type { BranchInfo } from '@omni/api-contract';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { MediaImage } from '../ui/MediaImage';
import { Text } from '../ui/Text';
import { ContactActions } from './ContactActions';
import { Gallery } from './Gallery';
import { HoursWeek, todayInJerusalem } from './HoursWeek';

/** The branch page: hero, name and address, contacts, this week's hours, gallery, then the caller's footer. */
export function BranchPage({
  info,
  onImageExpired,
  footer,
  headerAction,
}: {
  info: BranchInfo;
  onImageExpired: () => void;
  footer?: ReactNode;
  headerAction?: ReactNode;
}) {
  const { lang } = useLocale();
  const he = lang === 'he';
  return (
    <View style={styles.page}>
      <MediaImage
        media={info.background}
        style={styles.hero}
        onExpired={onImageExpired}
        accessibilityLabel={he ? info.name_he : info.name_en}
        testID="branch-hero"
      />
      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <Text variant="title">{he ? info.name_he : info.name_en}</Text>
          <Text variant="muted">{he ? info.address_he : info.address_en}</Text>
        </View>
        {headerAction}
      </View>
      <ContactActions info={info} os={Platform.OS === 'ios' ? 'ios' : 'android'} />
      <HoursWeek days={info.hours.days} today={todayInJerusalem()} />
      <Gallery items={info.gallery} onImageExpired={onImageExpired} />
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.l },
  hero: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.l, overflow: 'hidden' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.m },
  titleText: { flexShrink: 1, gap: space.xs },
});
