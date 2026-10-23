import { useRouter } from 'expo-router';
import { useLocale } from '../../i18n/LocaleProvider';
import { useActingRole } from '../../session/SessionProvider';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

/** Placeholder until the role screens arrive in a later plan. */
export default function Home() {
  const { t } = useLocale();
  const { role } = useActingRole();
  const router = useRouter();
  return (
    <Screen>
      <Text variant="title">{t('tabs.home')}</Text>
      {role ? <Text testID="home-placeholder">{t(`home.placeholder.${role}`)}</Text> : null}
      {role === 'receptionist' || role === 'manager' ? (
        <Button
          title={t('desk.open')}
          variant="secondary"
          onPress={() => router.push('/desk-approvals')}
          testID="desk-approvals-link"
        />
      ) : null}
    </Screen>
  );
}
