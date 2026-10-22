import { useLocale } from '../i18n/LocaleProvider';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';

export default function Index() {
  const { lang } = useLocale();
  return (
    <Screen>
      <Text variant="title">GymBro</Text>
      <Text variant="muted">{lang}</Text>
    </Screen>
  );
}
