import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { VisibilitySheet } from '../../../../cards/VisibilitySheet';
import { useCard } from '../../../../cards/queries';
import { pilotBranchId } from '../../../../env';
import { useLocale } from '../../../../i18n/LocaleProvider';
import { useActingRole } from '../../../../session/SessionProvider';
import { Banner } from '../../../../ui/Banner';
import { Button } from '../../../../ui/Button';
import { GlassSurface } from '../../../../ui/GlassSurface';
import { Text } from '../../../../ui/Text';

/** The manager's "Manage visibility" form sheet for one card. */
export default function VisibilityRoute() {
  const { t } = useLocale();
  const router = useRouter();
  const { staffId } = useLocalSearchParams<{ staffId: string }>();
  const { role } = useActingRole();
  const card = useCard(pilotBranchId(), staffId, role);
  return (
    <GlassSurface style={styles.fill}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {card.data ? (
        <VisibilitySheet key={card.data.staff_id} card={card.data} onDone={() => router.back()} />
      ) : card.isError ? (
        <>
          <Banner kind="error" message={t('branch.loadFailed')} />
          <Button title={t('common.retry')} onPress={() => void card.refetch()} testID="visibility-retry" />
        </>
      ) : (
        <Text variant="muted">{t('common.loading')}</Text>
      )}
      </ScrollView>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, body: { padding: 20, gap: 16 } });
