import { Stack } from 'expo-router';

/** Keeps the item screen inside the inbox tab instead of adding a fourth tab. */
export default function InboxLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
