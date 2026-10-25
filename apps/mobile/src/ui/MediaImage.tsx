import { Image, type ImageContentFit } from 'expo-image';
import { useRef } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { MediaRef } from '@omni/api-contract';
import { useTheme } from '../theme/ThemeProvider';

/**
 * A stored picture. The cache key is the `media_id`, which never changes for a stored file, so a re-signed URL still
 * hits the cache. When the signed link has expired the load fails and `onExpired` fires once per `media_id`, so the
 * screen can refetch and the picture comes back.
 */
export function MediaImage({
  media,
  style,
  contentFit = 'cover',
  onExpired,
  accessibilityLabel,
  testID,
}: {
  media: MediaRef | null;
  style: StyleProp<ViewStyle>;
  contentFit?: ImageContentFit;
  onExpired?: () => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  const { colors } = useTheme();
  const reported = useRef<string | null>(null);
  if (!media) {
    return (
      <View
        style={[styles.placeholder, { backgroundColor: colors.border }, style]}
        accessibilityLabel={accessibilityLabel}
        testID={testID ? `${testID}-placeholder` : undefined}
      >
        <Text style={{ color: colors.muted, fontSize: 24 }} accessibilityElementsHidden importantForAccessibility="no">
          {'▣'}
        </Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: media.url, cacheKey: media.media_id }}
      recyclingKey={media.media_id}
      style={style as never}
      contentFit={contentFit}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onError={() => {
        if (reported.current === media.media_id) return;
        reported.current = media.media_id;
        onExpired?.();
      }}
    />
  );
}

const styles = StyleSheet.create({ placeholder: { alignItems: 'center', justifyContent: 'center' } });
