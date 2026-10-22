import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { applyDirection, deviceLang, LocaleProvider } from '../i18n/LocaleProvider';
import { reloadApp } from '../i18n/reload';
import { ThemeProvider, useTheme } from '../theme/ThemeProvider';

function Shell() {
  const { name } = useTheme();
  return (
    <>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
    </>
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
        <LocaleProvider>
          <Shell />
        </LocaleProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
