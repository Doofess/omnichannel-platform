import { Redirect, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { pilotBranchId } from '../env';
import { nextRoute, shouldRedirect } from '../gate';
import { applyDirection, deviceLang, LocaleProvider } from '../i18n/LocaleProvider';
import { reloadApp } from '../i18n/reload';
import { SessionProvider, useActingRole, useMe, useSession } from '../session/SessionProvider';
import { ThemeProvider, useTheme } from '../theme/ThemeProvider';

/** Sends the user to the screen the session state calls for, whenever they are somewhere else. */
function GateRedirect() {
  const { session, ready } = useSession();
  const me = useMe();
  const acting = useActingRole();
  const pathname = usePathname();
  if (!ready || !acting.ready) return null;
  const target = nextRoute({
    session: session !== null,
    me: me.data,
    pilotBranchId: pilotBranchId(),
    actingRole: acting.role,
  });
  if (target === 'loading' || !shouldRedirect(pathname, target)) return null;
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
