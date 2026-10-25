import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { BranchPage } from '../../../branch/BranchPage';
import { useBranchInfo } from '../../../branch/queries';
import { TeamList } from '../../../branch/TeamList';
import { useTeam } from '../../../cards/queries';
import { pilotBranchId } from '../../../env';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useActingRole } from '../../../session/SessionProvider';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { Screen } from '../../../ui/Screen';
import { Text } from '../../../ui/Text';

/** The Branch tab: the branch page with the team list below it. Members, inactive ones too (D098), see the team. */
export default function BranchTab() {
  const { t } = useLocale();
  const router = useRouter();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const info = useBranchInfo(branchId);
  const team = useTeam(branchId, role);
  const refetch = () => {
    void info.refetch();
    void team.refetch();
  };
  return (
    <Screen>
      {/* The stack header floats over the page (transparent glass), so the content starts below it. */}
      <View style={{ height: 48 }} />
      {info.data ? (
        <BranchPage
          info={info.data}
          onImageExpired={refetch}
          headerAction={
            role === 'manager' ? (
              <Button
                title={t('branch.edit')}
                variant="secondary"
                onPress={() => router.push('/branch/edit-info')}
                testID="branch-edit"
              />
            ) : undefined
          }
          footer={
            <TeamList
              members={team.data ?? []}
              onOpen={(staffId) => router.push(`/branch/team/${staffId}`)}
              onImageExpired={refetch}
            />
          }
        />
      ) : info.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={refetch} testID="branch-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
    </Screen>
  );
}
