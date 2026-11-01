import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';

export const REASON_MAX = 500;

/** A manager books without taking a workout from the package: a reason of 1 to 500 characters is required. */
export function OverrideSheet({
  onConfirm,
  onClose,
  pending = false,
  banner,
}: {
  onConfirm: (reason: string) => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
}) {
  const { t } = useLocale();
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  return (
    <Sheet visible onClose={onClose} title={t('appointments.overrideOffer')} testID="override-sheet">
      {banner}
      <View style={styles.gap}>
        <Text>{t('appointments.overrideHelp')}</Text>
        <TextField
          label={t('appointments.reason')}
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={REASON_MAX}
          testID="override-reason"
        />
        <Button
          title={t('appointments.bookConfirm')}
          onPress={() => onConfirm(trimmed)}
          disabled={trimmed.length === 0}
          loading={pending}
          testID="override-confirm"
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ gap: { gap: 12 } });
