import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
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
  showClose = true,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  testID?: string;
  /** False leaves the window with the buttons its own content provides. */
  showClose?: boolean;
}) {
  const { t } = useLocale();
  const insets = useSafeAreaInsets();
  // A Modal is its own window with no blur target, so on Android a glass surface falls back to a translucent fill that
  // lets the page show through; the panel is opaque there. iOS keeps the glass.
  const Surface = Platform.OS === 'android' ? SolidPanel : GlassSurface;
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
          <Surface style={styles.panel}>
            <View style={styles.header}>
              <Text variant="title" accessibilityRole="header" style={styles.title} testID={testID ? `${testID}-title` : undefined}>
                {title}
              </Text>
              {showClose ? (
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
              ) : null}
            </View>
            <ScrollView testID={testID ? `${testID}-scroll` : undefined} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          </Surface>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SolidPanel({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View testID="sheet-surface" style={[{ backgroundColor: colors.glassSolid }, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.l },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  window: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: radius.xl, overflow: 'hidden' },
  panel: { padding: space.l, flexShrink: 1 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: space.m },
  title: { flex: 1 },
  content: { gap: space.m },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
