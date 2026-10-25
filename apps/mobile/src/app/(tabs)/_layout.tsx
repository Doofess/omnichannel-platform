import { Tabs } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GlassSurface, GlassTargetContext, type GlassTarget } from '../../ui/GlassSurface';
import { Text } from '../../ui/Text';
import { useLocale } from '../../i18n/LocaleProvider';
import { useTheme } from '../../theme/ThemeProvider';

/**
 * The tab label with a thick accent bar over it when the tab is active. The words keep the text color: yellow is
 * never text on white. (The label is rendered once per tab; the icon slot is rendered twice for a cross-fade.)
 */
function TabLabel({ focused, name, title }: { focused: boolean; name: string; title: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.label}>
      <View
        testID={focused ? `tab-active-${name}` : undefined}
        style={[styles.bar, { backgroundColor: focused ? colors.accent : 'transparent' }]}
      />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        style={{
          color: focused ? colors.text : colors.muted,
          fontWeight: focused ? '700' : '400',
          fontSize: 13,
        }}
      >
        {title}
      </Text>
    </View>
  );
}

/** The four tabs every role sees. */
export default function TabsLayout() {
  const { t } = useLocale();
  const { colors } = useTheme();
  const [target, setTarget] = useState<GlassTarget | null>(null);
  const screen = (name: 'home' | 'appointments' | 'branch' | 'inbox' | 'account', title: string) => ({
    title,
    tabBarButtonTestID: `tab-${name}`,
    tabBarLabel: ({ focused }: { focused: boolean }) => <TabLabel focused={focused} name={name} title={title} />,
    // Labels only. Without an icon React Navigation draws a placeholder glyph, and its slot pushed the label
    // under Android's gesture bar.
    tabBarIcon: () => null,
    tabBarIconStyle: { display: 'none' as const },
  });
  return (
    <GlassTargetContext.Provider value={{ target, setTarget }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.text,
          tabBarInactiveTintColor: colors.muted,
          tabBarStyle: {
            position: 'absolute' as const,
            borderTopColor: colors.border,
            backgroundColor: 'transparent',
          },
          tabBarBackground: () => <GlassSurface style={StyleSheet.absoluteFill} />,
        }}
      >
        <Tabs.Screen name="home" options={screen('home', t('tabs.home'))} />
        <Tabs.Screen name="appointments" options={screen('appointments', t('tabs.appointments'))} />
        <Tabs.Screen name="branch" options={screen('branch', t('tabs.branch'))} />
        <Tabs.Screen name="inbox" options={screen('inbox', t('tabs.inbox'))} />
        <Tabs.Screen name="account" options={screen('account', t('tabs.account'))} />
      </Tabs>
    </GlassTargetContext.Provider>
  );
}

const styles = StyleSheet.create({
  label: { alignItems: 'center', gap: 4, paddingTop: 4 },
  bar: { width: 36, height: 6, borderRadius: 3 },
});
