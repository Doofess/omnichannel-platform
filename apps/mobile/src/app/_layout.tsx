import { Redirect, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { nextRoute, shouldRedirect } from '../gate';
import { applyDirection, deviceLang, LocaleProvider, useLocale } from '../i18n/LocaleProvider';
import { reloadApp } from '../i18n/reload';
import { SessionProvider, useActingRole, useMe, useSession } from '../session/SessionProvider';
import { ThemeProvider, useTheme } from '../theme/ThemeProvider';
import { Button } from '../ui/Button';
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

function Shell() {
  const { name } = useTheme();
  const me = useMe();
  return (
    <LocaleProvider me={me.data ?? null}>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
      <GateRedirect />
    </LocaleProvider>
  );
}

export default function RootLayout() {
  useEffect(() => {
    // Direction follows the language; a flip needs one restart to apply.
    if (applyDirection(deviceLang())) void reloadApp();
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <Shell />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  retry: { alignItems: 'stretch', justifyContent: 'center', gap: 16, padding: 24 },
});
