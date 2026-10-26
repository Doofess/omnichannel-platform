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
  fallbackName,
}: {
  media: MediaRef | null;
  style: StyleProp<ViewStyle>;
  contentFit?: ImageContentFit;
  onExpired?: () => void;
  accessibilityLabel: string;
  testID?: string;
  /** Shown as initials on the surface colour when there is no picture; without it the surface stays plain. */
  fallbackName?: string;
}) {
  const { colors } = useTheme();
  const reported = useRef<string | null>(null);
  const initials = fallbackName ? initialsOf(fallbackName) : '';
  if (!media) {
    return (
      <View
        style={[styles.placeholder, { backgroundColor: colors.border }, style]}
        accessibilityLabel={accessibilityLabel}
        testID={testID ? `${testID}-placeholder` : undefined}
      >
        {initials ? (
          <Text style={{ color: colors.muted, fontSize: 18, fontWeight: '600' }} accessibilityElementsHidden importantForAccessibility="no">
            {initials}
          </Text>
        ) : null}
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

/** The first letter of the first two words, upper-cased for Latin letters. */
function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => Array.from(w)[0]?.toLocaleUpperCase('en') ?? '')
    .join('');
}

const styles = StyleSheet.create({ placeholder: { alignItems: 'center', justifyContent: 'center' } });
