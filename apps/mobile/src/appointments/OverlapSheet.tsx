import type { OverlapConflict } from '@omni/api-contract';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { Button } from '../ui/Button';
import { Ltr } from '../ui/Ltr';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { useDateText } from '../calendar/dates';
import { formatRange, localDate } from './time';

/**
 * Staff booking a member who already has an appointment then (D123): lists the clashing times and asks first.
 * Confirming resends the same booking with the server's confirmation token.
 */
export function OverlapSheet({
  conflicts,
  onConfirm,
  onClose,
  pending = false,
  banner,
}: {
  conflicts: readonly OverlapConflict[];
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
}) {
  const { t } = useLocale();
  const dates = useDateText();
  return (
    <Sheet visible onClose={onClose} title={t('appointments.overlapTitle')} testID="overlap-sheet">
      {banner}
      <Text>{t('appointments.overlapBody')}</Text>
      <View style={styles.list}>
        {conflicts.map((c) => (
          <Text key={`${c.starts_at}-${c.appointment_id ?? ''}`}>
            {dates.day(localDate(c.starts_at))} <Ltr>{formatRange(c.starts_at, c.ends_at)}</Ltr>
          </Text>
        ))}
      </View>
      <Button
        title={t('appointments.overlapConfirm')}
        onPress={onConfirm}
        loading={pending}
        testID="overlap-confirm"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({ list: { gap: 4 } });
