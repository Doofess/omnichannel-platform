import { useContext, useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import { HeaderHeightContext, NavigationContext } from 'expo-router/react-navigation';
import { BottomTabBarHeightContext } from 'expo-router/tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { GlassTargetContext, InsideGlassTargetContext } from './GlassSurface';

export function Screen({
  children,
  scroll = true,
  onRefresh,
  refreshing = false,
}: {
  children: ReactNode;
  scroll?: boolean;
  /** Pull to refresh: shown only on a scrolling screen. */
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabBar = useContext(BottomTabBarHeightContext) ?? 0;
  // A transparent (glass) stack header floats over the screen; its height already includes the status bar inset.
  const header = useContext(HeaderHeightContext) ?? 0;
  const { setTarget } = useContext(GlassTargetContext);
  const nav = useContext(NavigationContext);
  const targetRef = useRef<ComponentRef<typeof View>>(null);
  const android = Platform.OS === 'android';

  // Publish this screen's blur target while it is the focused one (Android blurs it behind the tab bar).
  useEffect(() => {
    if (!android) return;
    setTarget(targetRef);
    const off = nav?.addListener('focus', () => setTarget(targetRef));
    return () => off?.();
  }, [android, nav, setTarget]);

  const pad = {
    paddingTop: (header > 0 ? header : insets.top) + 16,
    paddingBottom: insets.bottom + 16 + tabBar,
  };
  const content = !scroll ? (
    <View style={[styles.body, pad, { backgroundColor: colors.bg }]}>{children}</View>
  ) : (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[styles.body, pad, { backgroundColor: colors.bg }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined}
    >
      {children}
    </ScrollView>
  );
  if (!android) return content;
  return (
    <BlurTargetView ref={targetRef} style={styles.fill}>
      <InsideGlassTargetContext.Provider value={true}>{content}</InsideGlassTargetContext.Provider>
    </BlurTargetView>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, paddingHorizontal: 20, gap: 16 },
  fill: { flex: 1 },
});
