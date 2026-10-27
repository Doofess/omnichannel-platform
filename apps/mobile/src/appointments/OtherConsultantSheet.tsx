import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';

/**
 * A counselling meeting with a consultant other than the member's regular one (plan 21, ruling 6): names both and asks
 * first. Booking anyway resends the same booking with `other_consultant_confirmed`; going back changes nothing.
 */
export function OtherConsultantSheet({
  member,
  assigned,
  chosen,
  onConfirm,
  onClose,
  pending = false,
  banner,
}: {
  member: string;
  assigned: string;
  chosen: string;
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <Sheet visible onClose={onClose} title={t('booking.otherConsultantTitle')} testID="other-consultant-sheet">
      {banner}
      <Text>{t('booking.otherConsultantBody', { member, assigned, chosen })}</Text>
      <View style={styles.gap}>
        <Button
          title={t('booking.otherConsultantConfirm')}
          onPress={onConfirm}
          loading={pending}
          testID="other-consultant-confirm"
        />
        <Button title={t('common.back')} variant="secondary" onPress={onClose} testID="other-consultant-back" />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ gap: { gap: 12 } });
