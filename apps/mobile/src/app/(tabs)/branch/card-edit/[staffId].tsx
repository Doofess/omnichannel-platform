import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { CardEditor } from '../../../../cards/CardEditor';
import { useCard, useMyCard } from '../../../../cards/queries';
import { pilotBranchId } from '../../../../env';
import { useLocale } from '../../../../i18n/LocaleProvider';
import { useActingRole } from '../../../../session/SessionProvider';
import { Banner } from '../../../../ui/Banner';
import { Button } from '../../../../ui/Button';
import { Screen } from '../../../../ui/Screen';
import { Text } from '../../../../ui/Text';

/** The card editor: the owner edits their own card; a manager edits someone else's with a reason. */
export default function CardEdit() {
  const { t } = useLocale();
  const router = useRouter();
  const { staffId } = useLocalSearchParams<{ staffId: string }>();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const card = useCard(branchId, staffId, role);
  const mine = useMyCard(branchId, role);
  // The mode needs the own-card answer: a failed check offers a retry, never a guess at manager mode.
  const mode = mine.data?.staff_id === staffId ? 'owner' : 'manager';
  const retry = () => Promise.all([card.isError ? card.refetch() : null, mine.isError ? mine.refetch() : null]);
  return (
    <Screen>
      {/* The stack header floats over the page (transparent glass), so the content starts below it. */}
      <View style={{ height: 48 }} />
      {card.data && mine.isSuccess ? (
        <CardEditor card={card.data} mode={mode} onSaved={() => router.back()} />
      ) : card.isError || mine.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={() => void retry()} testID="card-edit-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
    </Screen>
  );
}
