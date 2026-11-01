import type { BranchInfo } from '@omni/api-contract';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { useBranchInfo } from './queries';

/** Loads the branch page for an editor screen and hands it to `children` once it is there. */
export function EditShell({ children }: { children: (info: BranchInfo, branchId: string) => ReactNode }) {
  const { t } = useLocale();
  const branchId = pilotBranchId();
  const info = useBranchInfo(branchId);
  return (
    <Screen>
      {/* The stack header floats over the page (transparent glass), so the content starts below it. */}
      <View style={{ height: 48 }} />
      {info.data ? (
        children(info.data, branchId)
      ) : info.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={() => void info.refetch()} testID="edit-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
    </Screen>
  );
}
