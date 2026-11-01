import type { MediaRef } from '@omni/api-contract';
import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { GlassSurface } from './GlassSurface';
import { Ltr } from './Ltr';
import { Text } from './Text';
import { ZoomableImage } from './ZoomableImage';

/** Full-screen photo viewer: a horizontal pager of zoomable pictures, a glass close button and an `n / total` counter. */
export function ImageViewerModal({
  items,
  index,
  onClose,
}: {
  items: readonly MediaRef[];
  index: number;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [current, setCurrent] = useState(index);
  const pager = useRef<ScrollViewInstance>(null);

  // `contentOffset` places the first page on iOS; Android needs an explicit scroll once laid out.
  useEffect(() => {
    if (Platform.OS === 'android') pager.current?.scrollTo({ x: index * width, animated: false });
  }, [index, width]);

  const onEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    setCurrent(Math.min(Math.max(next, 0), items.length - 1));
  };

  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <ScrollView
          ref={pager}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: index * width, y: 0 }}
          onMomentumScrollEnd={onEnd}
          testID="viewer-pager"
        >
          {items.map((m, i) => (
            <View key={m.media_id} style={{ width, height }}>
              <ZoomableImage media={m} accessibilityLabel={`${i + 1} / ${items.length}`} />
            </View>
          ))}
        </ScrollView>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('viewer.close')}
          hitSlop={8}
          style={[styles.close, { top: insets.top + space.m }]}
        >
          <GlassSurface style={styles.closeGlass}>
            <Text style={styles.closeMark} accessibilityElementsHidden importantForAccessibility="no">
              {'✕'}
            </Text>
          </GlassSurface>
        </Pressable>
        <View testID="viewer-counter" style={[styles.counter, { bottom: insets.bottom + space.l }]}>
          <GlassSurface style={styles.counterGlass}>
            <Text>
              <Ltr>{`${current + 1} / ${items.length}`}</Ltr>
            </Text>
          </GlassSurface>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  close: { position: 'absolute', end: space.l },
  closeGlass: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeMark: { fontSize: 18 },
  counter: { position: 'absolute', alignSelf: 'center' },
  counterGlass: { borderRadius: radius.pill, overflow: 'hidden', paddingHorizontal: space.l, paddingVertical: space.s },
});
