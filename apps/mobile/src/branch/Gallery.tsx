import type { MediaRef } from '@omni/api-contract';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { ImageViewerModal } from '../ui/ImageViewerModal';
import { MediaImage } from '../ui/MediaImage';
import { Pressable3D } from '../ui/Pressable3D';
import { Text } from '../ui/Text';

/** A grid of branch photos; a tile opens the full-screen viewer at that photo. */
export function Gallery({ items, onImageExpired }: { items: readonly MediaRef[]; onImageExpired: () => void }) {
  const { t } = useLocale();
  const [index, setIndex] = useState<number | null>(null);
  if (items.length === 0) return null;
  return (
    <View style={styles.box}>
      <Text variant="title">{t('branch.gallery')}</Text>
      <View style={styles.grid}>
        {items.map((m, i) => (
          <Pressable3D
            key={m.media_id}
            testID={`gallery-tile-${i}`}
            accessibilityRole="button"
            accessibilityLabel={`${t('branch.gallery')} ${i + 1}`}
            onPress={() => setIndex(i)}
            style={styles.tile}
          >
            <MediaImage
              media={m}
              style={styles.image}
              onExpired={onImageExpired}
              accessibilityLabel={`${t('branch.gallery')} ${i + 1}`}
            />
          </Pressable3D>
        ))}
      </View>
      {index !== null ? <ImageViewerModal items={items} index={index} onClose={() => setIndex(null)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.m },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  tile: { width: 108, height: 108, borderRadius: radius.m, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
