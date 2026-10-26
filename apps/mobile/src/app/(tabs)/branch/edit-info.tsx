import type { BranchInfo, BranchInfoBody } from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../../../auth/errors';
import { normalizePhone } from '../../../auth/phone';
import { EditShell } from '../../../branch/EditShell';
import { useBranchSave } from '../../../branch/useBranchSave';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useFeedback } from '../../../ui/Feedback';
import { pickImage } from '../../../media/ports';
import { LocalMediaError, preparePhoto } from '../../../media/prepare';
import { uploadMedia } from '../../../media/upload';
import { useApi } from '../../../session/api';
import { useActingRole } from '../../../session/SessionProvider';
import { space } from '../../../theme/tokens';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { MediaImage } from '../../../ui/MediaImage';
import { Text } from '../../../ui/Text';
import { TextField } from '../../../ui/TextField';

const ADDRESS_MAX = 300;

type Slot =
  | { status: 'idle' }
  | { status: 'uploading'; uri: string }
  | { status: 'ready'; uri: string; mediaId: string }
  | { status: 'removed' };
type PhoneName = 'reception' | 'service' | 'whatsapp';
const PHONES: PhoneName[] = ['reception', 'service', 'whatsapp'];

/** Manager editor for the branch page text, phones and background. Gallery and map pin have their own screens. */
export default function EditInfo() {
  return <EditShell>{(info, branchId) => <InfoForm info={info} branchId={branchId} />}</EditShell>;
}

function InfoForm({ info, branchId }: { info: BranchInfo; branchId: string }) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const router = useRouter();
  const errorText = useErrorText();
  const api = useApi();
  const { role } = useActingRole();
  const save = useBranchSave(branchId, role);

  const [addressHe, setAddressHe] = useState(info.address_he);
  const [addressEn, setAddressEn] = useState(info.address_en);
  const [phones, setPhones] = useState<Record<PhoneName, string>>({
    reception: info.phones.reception?.e164 ?? '',
    service: info.phones.customer_service?.e164 ?? '',
    whatsapp: info.phones.whatsapp?.e164 ?? '',
  });
  const [blurred, setBlurred] = useState<Record<PhoneName, boolean>>({ reception: false, service: false, whatsapp: false });
  const [slot, setSlot] = useState<Slot>({ status: 'idle' });
  const [slotError, setSlotError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const mediaLocked = !info.media_complete;
  const phoneOk = (name: PhoneName) => {
    const v = phones[name].trim();
    return v === '' ? name !== 'whatsapp' : normalizePhone(v) !== null;
  };
  const e164 = (name: PhoneName) => (phones[name].trim() === '' ? null : normalizePhone(phones[name].trim()));
  const textOk = (v: string) => v.trim().length >= 1 && v.trim().length <= ADDRESS_MAX;
  const valid = textOk(addressHe) && textOk(addressEn) && PHONES.every(phoneOk);
  const uploading = slot.status === 'uploading';
  const canSave = valid && !uploading && !saving && role !== null;

  const pickBackground = async () => {
    if (!role) return;
    const picked = await pickImage();
    if (!picked) return;
    const previous = slot;
    setSlotError(null);
    setSlot({ status: 'uploading', uri: picked.uri });
    try {
      const prepared = await preparePhoto(picked);
      setSlot({ status: 'uploading', uri: prepared.uri });
      const mediaId = await uploadMedia(api, branchId, role, 'branch_background', prepared);
      setSlot({ status: 'ready', uri: prepared.uri, mediaId });
    } catch (e) {
      setSlot(previous);
      setSlotError(e instanceof LocalMediaError ? t(`media.${e.kind}` as StringKey) : errorText(e));
    }
  };

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    // `background_media_id` is sent only when the manager changed it; omitting it keeps the stored background (ruling 2).
    const body: BranchInfoBody = {
      address_he: addressHe.trim(),
      address_en: addressEn.trim(),
      reception_phone_e164: e164('reception'),
      customer_service_phone_e164: e164('service'),
      whatsapp_phone_e164: e164('whatsapp'),
      expected_version: info.version,
    };
    if (slot.status === 'ready') body.background_media_id = slot.mediaId;
    else if (slot.status === 'removed') body.background_media_id = null;
    try {
      await save.saveInfo(body);
      setSlot({ status: 'idle' });
      setSaved(true);
      success(t('feedback.saved'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const phoneField = (name: PhoneName, label: StringKey) => (
    <TextField
      label={t(label)}
      value={phones[name]}
      onChangeText={(v) => {
        setPhones((p) => ({ ...p, [name]: v }));
        setBlurred((b) => ({ ...b, [name]: false }));
      }}
      onBlur={() => setBlurred((b) => ({ ...b, [name]: true }))}
      keyboardType="phone-pad"
      error={blurred[name] && !phoneOk(name) ? t('branchEdit.phoneInvalid') : undefined}
      testID={`info-phone-${name}`}
    />
  );

  const hasBackground = slot.status === 'removed' ? false : slot.status !== 'idle' || info.background !== null;

  return (
    <View style={styles.box}>
      {error ? <Banner kind="error" message={error} testID="info-error" /> : null}
      {saved ? <Banner kind="success" message={t('branchEdit.saved')} testID="info-saved" /> : null}

      <TextField label={t('branchEdit.addressHe')} value={addressHe} onChangeText={setAddressHe} maxLength={ADDRESS_MAX} testID="info-address-he" />
      <TextField label={t('branchEdit.addressEn')} value={addressEn} onChangeText={setAddressEn} maxLength={ADDRESS_MAX} testID="info-address-en" />
      {phoneField('reception', 'branchEdit.receptionPhone')}
      {phoneField('service', 'branchEdit.servicePhone')}
      {phoneField('whatsapp', 'branchEdit.whatsappPhone')}

      <View style={styles.section}>
        <Text variant="title">{t('branchEdit.background')}</Text>
        {slot.status === 'ready' || slot.status === 'uploading' ? (
          <Image source={{ uri: slot.uri }} style={styles.background} contentFit="cover" testID="background-preview" />
        ) : slot.status === 'idle' ? (
          <MediaImage media={info.background} style={styles.background} accessibilityLabel={t('branchEdit.background')} />
        ) : null}
        {mediaLocked ? <Text variant="muted">{t('branch.mediaUnavailable')}</Text> : null}
        {slotError ? <Banner kind="error" message={slotError} /> : null}
        <Button
          title={t(hasBackground ? 'media.replace' : 'media.pick')}
          variant="secondary"
          onPress={() => void pickBackground()}
          disabled={mediaLocked || uploading}
          loading={uploading}
          testID="background-pick"
        />
        {hasBackground ? (
          <Button
            title={t('media.remove')}
            variant="secondary"
            onPress={() => {
              setSlotError(null);
              setSlot({ status: 'removed' });
            }}
            disabled={mediaLocked || uploading}
            testID="background-remove"
          />
        ) : null}
      </View>

      <Button title={t('branchEdit.save')} onPress={() => void submit()} disabled={!canSave} loading={saving} testID="info-save" />
      <Button title={t('branchEdit.gallery')} variant="secondary" onPress={() => router.push('/branch/edit-gallery')} testID="info-gallery" />
      <Button title={t('branchEdit.location')} variant="secondary" onPress={() => router.push('/branch/edit-location')} testID="info-location" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.l },
  section: { gap: space.s },
  background: { width: '100%', height: 140, borderRadius: 12 },
});
