import { Stack } from 'expo-router';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useGlassHeaderOptions } from '../../../ui/GlassHeader';

/** Keeps the appointment screens inside the appointments tab. */
export default function AppointmentsLayout() {
  const { t } = useLocale();
  const glass = useGlassHeaderOptions();
  return (
    <Stack screenOptions={glass}>
      <Stack.Screen name="index" options={{ title: t('tabs.appointments') }} />
      <Stack.Screen name="[id]" options={{ title: t('appointments.detail') }} />
      <Stack.Screen name="book-self" options={{ title: t('appointments.bookTitle') }} />
      <Stack.Screen name="book" options={{ title: t('appointments.bookTitle') }} />
      <Stack.Screen name="move/[id]" options={{ title: t('appointments.moveAction') }} />
    </Stack>
  );
}
