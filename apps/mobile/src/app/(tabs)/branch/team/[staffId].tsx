import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { CardView, type CardViewer } from '../../../../cards/CardView';
import { VisibilitySheet } from '../../../../cards/VisibilitySheet';
import { useCard, useMyCard } from '../../../../cards/queries';
import { isApiProblem } from '../../../../auth/errors';
import { pilotBranchId } from '../../../../env';
import { useLocale } from '../../../../i18n/LocaleProvider';
import { useActingRole } from '../../../../session/SessionProvider';
import { Banner } from '../../../../ui/Banner';
import { Button } from '../../../../ui/Button';
import { Screen } from '../../../../ui/Screen';
import { Sheet } from '../../../../ui/Sheet';
import { Text } from '../../../../ui/Text';

/**
 * One team member's card. The viewer is the owner when this is the caller's own card (even when acting as manager),
 * else a manager when acting as one, else anyone else.
 */
export default function TeamCard() {
  const { t } = useLocale();
  const router = useRouter();
  const { staffId } = useLocalSearchParams<{ staffId: string }>();
  const branchId = pilotBranchId();
  const [manageOpen, setManageOpen] = useState(false);
  const { role } = useActingRole();
  const card = useCard(branchId, staffId, role);
  const mine = useMyCard(branchId, role);
  const notFound = isApiProblem(card.error) && card.error.code === 'NOT_FOUND';
  // Who the viewer is waits for the own-card answer so a manager's own card never flashes the manager view.
  const viewer: CardViewer =
    mine.data?.staff_id === staffId ? 'owner' : role === 'manager' ? 'manager' : 'other';
  const retry = () => Promise.all([card.isError ? card.refetch() : null, mine.isError ? mine.refetch() : null]);
  return (
    <Screen scroll={false}>
      {/* The stack header floats over the page (transparent glass), so the content starts below it. */}
      <View style={{ height: 48 }} />
      {card.data && mine.isSuccess ? (
        <CardView
          card={card.data}
          viewer={viewer}
          onEdit={() => router.push(`/branch/card-edit/${staffId}`)}
          onManage={() => setManageOpen(true)}
          onImageExpired={() => void card.refetch()}
        />
      ) : notFound ? (
        <Text variant="muted">{t('card.notFound')}</Text>
      ) : card.isError || mine.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={() => void retry()} testID="card-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
      {card.data ? (
        <Sheet visible={manageOpen} onClose={() => setManageOpen(false)} title={t('visibility.title')} testID="visibility">
          <VisibilitySheet key={card.data.staff_id} card={card.data} onDone={() => setManageOpen(false)} />
        </Sheet>
      ) : null}
    </Screen>
  );
}
