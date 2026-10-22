import { useLocale } from '../../i18n/LocaleProvider';
import { useActingRole } from '../../session/SessionProvider';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

/** Placeholder until the role screens arrive in a later plan. */
export default function Home() {
  const { t } = useLocale();
  const { role } = useActingRole();
  return (
    <Screen>
      <Text variant="title">{t('tabs.home')}</Text>
      {role ? <Text testID="home-placeholder">{t(`home.placeholder.${role}`)}</Text> : null}
    </Screen>
  );
}
