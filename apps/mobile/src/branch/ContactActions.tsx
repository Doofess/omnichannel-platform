import type { BranchInfo, BranchPhone } from '@omni/api-contract';
import { Linking, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { space } from '../theme/tokens';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';

const open = (url: string) => {
  void Linking.openURL(url).catch(() => {});
};

function PhoneRow({ label, phone }: { label: string; phone: BranchPhone }) {
  return (
    <Card onPress={() => open(phone.tel_url)} testID={`phone-${phone.e164}`}>
      <View style={styles.phone}>
        <Text>{label}</Text>
        <Text>
          <Ltr>{phone.e164}</Ltr>
        </Text>
      </View>
    </Card>
  );
}

/** Map buttons (only with a verified pin; Apple Maps only on iOS), the two phone rows and the WhatsApp button (ruling 5). */
export function ContactActions({ info, os }: { info: BranchInfo; os: 'ios' | 'android' }) {
  const { t } = useLocale();
  const { reception, customer_service } = info.phones;
  return (
    <View style={styles.box}>
      {info.map_links ? (
        <View style={styles.maps}>
          <Button title={t('branch.mapsGoogle')} variant="secondary" onPress={() => open(info.map_links!.google)} />
          <Button title={t('branch.mapsWaze')} variant="secondary" onPress={() => open(info.map_links!.waze)} />
          {os === 'ios' ? (
            <Button title={t('branch.mapsApple')} variant="secondary" onPress={() => open(info.map_links!.apple)} />
          ) : null}
        </View>
      ) : null}
      {reception ? <PhoneRow label={t('branch.reception')} phone={reception} /> : null}
      {customer_service ? <PhoneRow label={t('branch.customerService')} phone={customer_service} /> : null}
      {info.whatsapp_url ? (
        <Button title={t('branch.contactWhatsApp')} onPress={() => open(info.whatsapp_url!)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.m },
  maps: { gap: space.s },
  phone: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.m },
});
