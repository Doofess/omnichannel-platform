import type { StaffCard } from '@omni/api-contract';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { Button } from '../ui/Button';
import { GlassSurface } from '../ui/GlassSurface';
import { Ltr } from '../ui/Ltr';
import { MediaImage } from '../ui/MediaImage';
import { Pressable3D } from '../ui/Pressable3D';
import { Text } from '../ui/Text';
import { CertificateTiles, HiddenBadge } from './CertificateTiles';
import { SocialLinks } from './SocialLinks';

export type CardViewer = 'other' | 'owner' | 'manager';

const PHOTO = 96;

const open = (url: string) => {
  void Linking.openURL(url).catch(() => {});
};

/**
 * A staff card: hero, round photo, name and roles, bio, phone actions, links and certificates. Owners and managers also
 * see which items are hidden; they get the floating edit button, and managers the visibility action (ruling 11).
 */
export function CardView({
  card,
  viewer,
  onEdit,
  onManage,
  onImageExpired,
}: {
  card: StaffCard;
  viewer: CardViewer;
  onEdit?: () => void;
  onManage?: () => void;
  onImageExpired: () => void;
}) {
  const { t } = useLocale();
  const { colors } = useTheme();
  const privileged = viewer !== 'other';
  const roles = card.roles
    .filter((r) => r === 'trainer' || r === 'consultant')
    .map((r) => t(r === 'trainer' ? 'team.role.trainer' : 'team.role.consultant'))
    .join(' · ');
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <MediaImage
          media={card.background}
          style={styles.hero}
          onExpired={onImageExpired}
          accessibilityLabel={card.display_name}
          testID="card-hero"
        />
        {privileged && card.background_hidden ? <HiddenBadge /> : null}
        <View style={styles.identity}>
          <MediaImage
            media={card.photo}
            style={[styles.photo, { borderColor: colors.bg }]}
            onExpired={onImageExpired}
            accessibilityLabel={card.display_name}
            fallbackName={card.display_name}
            testID="card-photo"
          />
          <Text variant="title">{card.display_name}</Text>
          {roles ? <Text variant="muted">{roles}</Text> : null}
          {privileged && card.hidden ? <HiddenBadge /> : null}
          {privileged && card.photo_hidden ? <HiddenBadge /> : null}
        </View>
        {viewer === 'manager' && onManage ? (
          <Button title={t('card.manage')} variant="secondary" onPress={onManage} testID="card-manage" />
        ) : null}
        {card.bio ? <Text>{card.bio}</Text> : null}
        {card.phone ? (
          <View style={styles.phone}>
            <Text>
              <Ltr>{card.phone.e164}</Ltr>
            </Text>
            <View style={styles.phoneButtons}>
              <Button title={t('card.call')} variant="secondary" onPress={() => open(`tel:${card.phone!.e164}`)} />
              <Button title={t('card.whatsapp')} onPress={() => open(card.phone!.whatsapp_url)} />
            </View>
          </View>
        ) : null}
        <SocialLinks links={card.social_links} />
        <CertificateTiles
          staffId={card.staff_id}
          items={card.certificates}
          showHidden={privileged}
          onImageExpired={onImageExpired}
        />
        {/* Room under the content for the floating edit button. */}
        {privileged && onEdit ? <View style={styles.floatSpace} /> : null}
      </ScrollView>
      {privileged && onEdit ? (
        <View style={styles.float} pointerEvents="box-none">
          <Pressable3D accessibilityRole="button" accessibilityLabel={t('card.edit')} onPress={onEdit} testID="card-edit">
            <GlassSurface style={styles.floatGlass}>
              <Text>{t('card.edit')}</Text>
            </GlassSurface>
          </Pressable3D>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { gap: space.l },
  hero: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.l, overflow: 'hidden' },
  identity: { gap: space.xs, marginTop: -PHOTO / 2, paddingHorizontal: space.l, alignItems: 'flex-start' },
  photo: { width: PHOTO, height: PHOTO, borderRadius: PHOTO / 2, overflow: 'hidden', borderWidth: 4 },
  phone: { gap: space.s },
  phoneButtons: { gap: space.s },
  floatSpace: { height: 64 },
  float: { position: 'absolute', bottom: space.l, end: space.l },
  floatGlass: { borderRadius: radius.pill, overflow: 'hidden', paddingHorizontal: space.xl, paddingVertical: space.m },
});
