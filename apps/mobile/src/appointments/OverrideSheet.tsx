import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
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
  counselling = false,
}: {
  onConfirm: (reason: string) => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
  /** A counselling meeting: the copy names the counselling session, not a workout. */
  counselling?: boolean;
}) {
  const { t } = useLocale();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const trimmed = reason.trim();
  const confirm = () => {
    if (!trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    onConfirm(trimmed);
  };
  return (
    <Sheet visible onClose={onClose} title={t(counselling ? 'appointments.overrideOfferCounselling' : 'appointments.overrideOffer')} testID="override-sheet">
      {banner}
      <View style={styles.gap}>
        <Text>{t(counselling ? 'appointments.overrideHelpCounselling' : 'appointments.overrideHelp')}</Text>
        <TextField
          label={t('appointments.reason')}
          value={reason}
          onChangeText={(v) => {
            setReason(v);
            if (v.trim()) setReasonError(false);
          }}
          error={reasonError ? t('common.reasonRequired') : undefined}
          inputRef={reasonRef}
          multiline
          maxLength={REASON_MAX}
          testID="override-reason"
        />
        <Button
          title={t('appointments.bookConfirm')}
          onPress={confirm}
          loading={pending}
          testID="override-confirm"
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ gap: { gap: 12 } });
