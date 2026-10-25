import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { GlassSurface } from './GlassSurface';
import { Text } from './Text';

/** A bottom sheet: a dimmed backdrop that closes it, and a glass panel with a title and a close button. */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  testID?: string;
}) {
  const { t } = useLocale();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root} testID={testID}>
        <Pressable
          testID={testID ? `${testID}-backdrop` : undefined}
          accessible={false}
          onPress={onClose}
          style={styles.backdrop}
        />
        <GlassSurface style={[styles.panel, { paddingBottom: insets.bottom + space.l }]}>
          <View style={styles.header}>
            <Text variant="title" accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            <Pressable
              testID={testID ? `${testID}-close` : undefined}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              onPress={onClose}
              style={styles.close}
            >
              <Text accessibilityElementsHidden importantForAccessibility="no">
                {'✕'}
              </Text>
            </Pressable>
          </View>
          {children}
        </GlassSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  panel: {
    borderTopStartRadius: radius.xl,
    borderTopEndRadius: radius.xl,
    overflow: 'hidden',
    paddingHorizontal: space.l,
    paddingTop: space.l,
    maxHeight: '85%',
  },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: space.m },
  title: { flex: 1 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
