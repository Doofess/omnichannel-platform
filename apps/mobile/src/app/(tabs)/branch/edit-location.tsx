import type { BranchInfo, BranchLocationBody } from '@omni/api-contract';
import { useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, View } from 'react-native';
import { useErrorText } from '../../../auth/errors';
import { EditShell } from '../../../branch/EditShell';
import { useBranchSave } from '../../../branch/useBranchSave';
import { mapsPickerAvailable } from '../../../env';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useFeedback } from '../../../ui/Feedback';
import { googleMapsCheckHref, parseMapsLink } from '../../../maps/parseMapsLink';
import { PinPicker, type Pin } from '../../../maps/PinPicker';
import { useActingRole } from '../../../session/SessionProvider';
import { space } from '../../../theme/tokens';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { Text } from '../../../ui/Text';
import { TextField } from '../../../ui/TextField';

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** A coordinate text field's value, or null when it is empty, not a number or out of range. */
function readCoordinate(text: string, limit: number): number | null {
  if (text.trim() === '') return null;
  const n = Number(text.trim());
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

/** Manager editor for the map pin: drag on a map, paste a Google Maps link, or type latitude and longitude. */
export default function EditLocation() {
  return <EditShell>{(info, branchId) => <LocationForm info={info} branchId={branchId} />}</EditShell>;
}

function LocationForm({ info, branchId }: { info: BranchInfo; branchId: string }) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const save = useBranchSave(branchId, role);

  const [lat, setLat] = useState(info.location ? String(info.location.lat) : '');
  const [lng, setLng] = useState(info.location ? String(info.location.lng) : '');
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  // The Google place a pasted link named; any other way of setting the pin drops it, since the pin is no longer that place.
  const [placeRef, setPlaceRef] = useState<string | null>(info.location?.google_place_id ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latN = readCoordinate(lat, 90);
  const lngN = readCoordinate(lng, 180);
  const pin: Pin | null = latN !== null && lngN !== null ? { lat: round6(latN), lng: round6(lngN) } : null;
  // The map needs a key on Android; iOS uses Apple Maps. Without one the link and coordinate fields still work.
  const showPicker = mapsPickerAvailable() || Platform.OS === 'ios';

  const setPinText = (p: Pin) => {
    setLat(String(round6(p.lat)));
    setLng(String(round6(p.lng)));
  };

  const onPaste = (text: string) => {
    setPaste(text);
    setPlaceRef(null);
    if (text.trim() === '') {
      setPasteError(null);
      return;
    }
    const parsed = parseMapsLink(text);
    if (parsed.ok) {
      setPasteError(null);
      setPinText(parsed);
      setPlaceRef(parsed.placeRef ?? null);
    } else {
      setPasteError(t(parsed.reason === 'short' ? 'branch.location.shortLink' : 'branch.location.unrecognised'));
    }
  };

  const onDrag = (p: Pin) => {
    setPinText(p);
    setPlaceRef(null);
    setPaste('');
    setPasteError(null);
  };

  const write = async (location: BranchLocationBody['location']) => {
    if (saving || role === null) return;
    setSaving(true);
    setError(null);
    try {
      const next = await save.saveLocation({ location, expected_version: info.version });
      if (location === null) {
        setLat('');
        setLng('');
        setPaste('');
      }
      success(t('feedback.saved'));
      return next;
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const removePin = () =>
    Alert.alert(t('branch.location.removeConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('branch.location.remove'), style: 'destructive', onPress: () => void write(null) },
    ]);

  return (
    <View style={styles.box}>
      {error ? <Banner kind="error" message={error} testID="loc-error" /> : null}

      {showPicker ? (
        <View style={styles.section}>
          <PinPicker value={pin} onChange={onDrag} />
          <Text variant="muted">{t('branch.location.dragHint')}</Text>
        </View>
      ) : null}

      <TextField
        label={t('branch.location.paste')}
        value={paste}
        onChangeText={onPaste}
        error={pasteError ?? undefined}
        keyboardType="email-address"
        testID="loc-paste"
      />
      <TextField
        label={t('branch.location.lat')}
        value={lat}
        onChangeText={(v) => {
          setLat(v);
          setPlaceRef(null);
          setPasteError(null);
        }}
        keyboardType="numeric"
        testID="loc-lat"
      />
      <TextField
        label={t('branch.location.lng')}
        value={lng}
        onChangeText={(v) => {
          setLng(v);
          setPlaceRef(null);
          setPasteError(null);
        }}
        keyboardType="numeric"
        testID="loc-lng"
      />

      <Button
        title={t('branch.location.check')}
        variant="secondary"
        onPress={() =>
          void Linking.openURL(googleMapsCheckHref(pin!.lat, pin!.lng, placeRef ?? undefined))
        }
        disabled={pin === null}
        testID="loc-check"
      />
      <Button
        title={t('branchEdit.save')}
        onPress={() => void write(pin && { ...pin, ...(placeRef ? { google_place_id: placeRef } : {}) })}
        disabled={pin === null || saving || role === null}
        loading={saving}
        testID="loc-save"
      />
      {info.location ? (
        <Button
          title={t('branch.location.remove')}
          variant="danger"
          onPress={removePin}
          disabled={saving}
          testID="loc-remove"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.l },
  section: { gap: space.s },
});
