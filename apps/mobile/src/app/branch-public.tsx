import { View } from 'react-native';
import { BranchPage } from '../branch/BranchPage';
import { useBranchInfo } from '../branch/queries';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';

/** The branch page before sign-in (D208): one branch (D231), so no picker. Also reachable once signed in. */
export default function BranchPublic() {
  const { t } = useLocale();
  const query = useBranchInfo(pilotBranchId());
  return (
    <Screen>
      {/* The stack header floats over the page (transparent glass), so the content starts below it. */}
      <View style={{ height: 48 }} />
      {query.data ? (
        <BranchPage info={query.data} onImageExpired={() => void query.refetch()} />
      ) : query.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={() => void query.refetch()} testID="branch-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
    </Screen>
  );
}
