import { Redirect, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { nextRoute, shouldRedirect } from '../gate';
import { applyDirection, deviceLang, directionLang, LocaleProvider, useLocale } from '../i18n/LocaleProvider';
import { reloadApp } from '../i18n/reload';
import { SessionProvider, useActingRole, useMe, useSession } from '../session/SessionProvider';
import { ThemeProvider, useTheme } from '../theme/ThemeProvider';
import { Button } from '../ui/Button';
import { FeedbackProvider } from '../ui/Feedback';
import { useGlassHeaderOptions } from '../ui/GlassHeader';
import { Text } from '../ui/Text';

/** Sends the user to the screen the session state calls for, whenever they are somewhere else. */
function GateRedirect() {
  const { session, ready } = useSession();
  const me = useMe();
  const acting = useActingRole();
  const pathname = usePathname();
  const errorText = useErrorText();
  const { t } = useLocale();
  const { colors } = useTheme();
  if (!ready || !acting.ready) return null;
  const target = nextRoute({
    session: session !== null,
    me: me.data,
    pilotBranchId: pilotBranchId(),
    actingRole: acting.role,
  });
  if (target === 'loading') {
    // A failed read of the account (offline, a server error) would otherwise leave the app blank forever.
    if (!me.isError || me.data || me.isFetching) return null;
    return (
      <View style={[StyleSheet.absoluteFill, styles.retry, { backgroundColor: colors.bg }]}>
        <Text>{errorText(me.error)}</Text>
        <Button title={t('common.retry')} onPress={() => void me.refetch()} testID="gate-retry" />
      </View>
    );
  }
  if (!shouldRedirect(pathname, target)) return null;
  return <Redirect href={target} />;
}

/** The stack: the branch page keeps a floating glass header with a back button; every other screen has none. */
function AppStack() {
  const { t } = useLocale();
  const glass = useGlassHeaderOptions();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen
        name="branch-public"
        options={{
          ...glass,
          title: t('branch.title'),
        }}
      />
      <Stack.Screen name="colours" options={{ ...glass, title: t('colours.title') }} />
      <Stack.Screen
        name="certificate/[staffId]/[certificateId]"
        options={{
          ...glass,
          title: t('certificate.title'),
        }}
      />
    </Stack>
  );
}

function Shell() {
  const { name } = useTheme();
  const { session, ready } = useSession();
  const me = useMe();
  const lang = directionLang({ ready, signedIn: session !== null, language: me.data?.language }, deviceLang());
  useEffect(() => {
    // Direction follows the language in use; a flip needs one restart to apply.
    if (lang !== null && applyDirection(lang)) void reloadApp(lang).catch(() => {});
  }, [lang]);
  return (
    <LocaleProvider me={me.data ?? null}>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <FeedbackProvider>
        <AppStack />
        <GateRedirect />
      </FeedbackProvider>
    </LocaleProvider>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ThemeProvider>
          <SessionProvider>
            <Shell />
          </SessionProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  retry: { alignItems: 'stretch', justifyContent: 'center', gap: 16, padding: 24 },
});
