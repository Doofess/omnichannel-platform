import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale } from '../i18n/LocaleProvider';
import { radius, space } from '../theme/tokens';
import { GlassSurface } from './GlassSurface';
import { Text } from './Text';

/**
 * A pop-up window centred on the screen (user preference, 2026-10-26: not a bottom pane): a dimmed backdrop that
 * closes it, and a glass panel with a title and a close button. The window rises above the keyboard (padding on both
 * platforms: Android runs edge-to-edge, so the window does not resize for it), keeping a typed reason and the confirm
 * button in view.
 */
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
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      testID={testID ? `${testID}-modal` : undefined}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.root, { paddingTop: insets.top + space.l, paddingBottom: insets.bottom + space.l }]}
        testID={testID}
      >
        <Pressable
          testID={testID ? `${testID}-backdrop` : undefined}
          accessible={false}
          onPress={onClose}
          style={styles.backdrop}
        />
        <View style={styles.window} testID={testID ? `${testID}-panel` : undefined}>
          <GlassSurface style={styles.panel}>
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
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.l },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  window: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: radius.xl, overflow: 'hidden' },
  panel: { padding: space.l },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: space.m },
  title: { flex: 1 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
