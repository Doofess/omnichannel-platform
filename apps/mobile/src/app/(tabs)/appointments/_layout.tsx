import { Stack } from 'expo-router';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useGlassHeaderOptions } from '../../../ui/GlassHeader';

/** Opening a detail from another tab still builds this stack with the list beneath it. */
export const unstable_settings = { anchor: 'index' };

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
      <Stack.Screen name="handoff/[id]" options={{ title: t('handoff.action') }} />
      <Stack.Screen name="members" options={{ title: t('members.title') }} />
      <Stack.Screen name="member/[id]" options={{ title: t('members.title') }} />
      <Stack.Screen name="link/[memberId]" options={{ title: t('partner.link') }} />
      <Stack.Screen name="standing/[memberId]" options={{ title: t('standing.title') }} />
    </Stack>
  );
}
