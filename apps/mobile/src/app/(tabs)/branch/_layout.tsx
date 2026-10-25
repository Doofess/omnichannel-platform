import { Stack } from 'expo-router';
import { useLocale } from '../../../i18n/LocaleProvider';
import { GlassHeader } from '../../../ui/GlassHeader';

/** Keeps the team card and the editors inside the branch tab. */
export default function BranchLayout() {
  const { t } = useLocale();
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerTransparent: true,
        headerBackground: () => <GlassHeader />,
      }}
    >
      <Stack.Screen name="index" options={{ title: t('tabs.branch') }} />
      <Stack.Screen name="team/[staffId]" options={{ title: t('team.title') }} />
      <Stack.Screen name="card-edit/[staffId]" options={{ title: t('cardEdit.title') }} />
      <Stack.Screen
        name="visibility/[staffId]"
        options={{ title: t('visibility.title'), presentation: 'formSheet', sheetAllowedDetents: [0.6, 1], headerShown: false }}
      />
    </Stack>
  );
}
