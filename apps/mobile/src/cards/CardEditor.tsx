import type { CardBody, StaffCard } from '@omni/api-contract';
import { normalizeSocialLink, SOCIAL_PLATFORMS, type SocialPlatform } from '@omni/booking-domain/profile';
import type { StringKey } from '@omni/strings';
import { Image } from 'expo-image';
import { useRef, useState, type ComponentRef } from 'react';
import { Alert, StyleSheet, Switch, TextInput, View } from 'react-native';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { pickImage } from '../media/ports';
import { LocalMediaError, preparePhoto } from '../media/prepare';
import { uploadMedia } from '../media/upload';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { space } from '../theme/tokens';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Ltr } from '../ui/Ltr';
import { MediaImage } from '../ui/MediaImage';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { CertificateEditor } from './CertificateEditor';
import { useCardSave } from './useCardSave';

const BIO_MAX = 1000;
const CERTIFICATES_MAX = 12;

type Slot =
  | { status: 'idle' }
  | { status: 'uploading'; uri: string }
  | { status: 'ready'; uri: string; mediaId: string }
  | { status: 'removed' };
type SlotName = 'photo' | 'background';

const sorted = (links: { platform: string; url: string }[]) =>
  links.map((l) => `${l.platform}|${l.url}`).sort().join('\n');

/**
 * Edits one staff card. `owner` is the card's own person; `manager` is a manager on someone else's card, who gives a
 * reason, can only turn the phone off, and never sees it while it is off. The save sends only what changed.
 */
export function CardEditor({
  card,
  mode,
  onSaved,
}: {
  card: StaffCard;
  mode: 'owner' | 'manager';
  onSaved?: (card: StaffCard) => void;
}) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const api = useApi();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const save = useCardSave(branchId, card.staff_id, role);
  const manager = mode === 'manager';

  const [bio, setBio] = useState(card.bio ?? '');
  const [phone, setPhone] = useState(card.phone_visible ?? false);
  const [links, setLinks] = useState<Record<string, string>>(() =>
    Object.fromEntries(card.social_links.map((l) => [l.platform, l.url])),
  );
  const [blurred, setBlurred] = useState<Record<string, boolean>>({});
  const [serverLinkErrors, setServerLinkErrors] = useState<Record<string, boolean>>({});
  const [slots, setSlots] = useState<Record<SlotName, Slot>>({ photo: { status: 'idle' }, background: { status: 'idle' } });
  const [slotErrors, setSlotErrors] = useState<Record<SlotName, string | null>>({ photo: null, background: null });
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [certError, setCertError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [certBusy, setCertBusy] = useState(false);

  const mediaLocked = !card.media_complete;
  const reasonText = reason.trim();
  const reasonMissing = manager && reasonText === '';

  const linkValid = (platform: string, value: string) =>
    value.trim() === '' || normalizeSocialLink(platform as SocialPlatform, value.trim()).ok;
  const filledLinks = SOCIAL_PLATFORMS.filter((p) => (links[p] ?? '').trim() !== '');
  const linksInvalid = filledLinks.some((p) => !linkValid(p, links[p]!));

  const setSlot = (name: SlotName, slot: Slot) => setSlots((s) => ({ ...s, [name]: slot }));
  const setSlotError = (name: SlotName, text: string | null) => setSlotErrors((s) => ({ ...s, [name]: text }));

  const mediaMessage = (e: unknown) =>
    e instanceof LocalMediaError ? t(`media.${e.kind}` as StringKey) : errorText(e);

  // The upload starts as soon as a picture is picked. A failed one keeps the previous state and every other edit.
  const pick = async (name: SlotName) => {
    if (!role) return;
    const picked = await pickImage();
    if (!picked) return;
    const previous = slots[name];
    setSlotError(name, null);
    setSlot(name, { status: 'uploading', uri: picked.uri });
    try {
      const prepared = await preparePhoto(picked);
      setSlot(name, { status: 'uploading', uri: prepared.uri });
      const mediaId = await uploadMedia(api, branchId, role, name === 'photo' ? 'staff_photo' : 'staff_background', prepared);
      setSlot(name, { status: 'ready', uri: prepared.uri, mediaId });
    } catch (e) {
      setSlot(name, previous);
      setSlotError(name, mediaMessage(e));
    }
  };

  const body = (): CardBody => {
    const b: CardBody = { expected_version: card.version };
    const trimmedBio = bio.trim();
    if (trimmedBio !== (card.bio ?? '').trim()) b.bio = trimmedBio === '' ? null : trimmedBio;
    if (phone !== (card.phone_visible ?? false)) b.phone_visible = phone;
    const next = filledLinks.map((p) => ({
      platform: p,
      url: (normalizeSocialLink(p, links[p]!.trim()) as { ok: true; url: string }).url,
    }));
    if (!linksInvalid && sorted(next) !== sorted(card.social_links)) b.social_links = next;
    for (const name of ['photo', 'background'] as const) {
      const slot = slots[name];
      const key = name === 'photo' ? 'photo_media_id' : 'background_media_id';
      if (slot.status === 'ready') b[key] = slot.mediaId;
      else if (slot.status === 'removed') b[key] = null;
    }
    return b;
  };

  const draft = body();
  const changed = Object.keys(draft).some((k) => k !== 'expected_version');
  const uploading = slots.photo.status === 'uploading' || slots.background.status === 'uploading';
  const canSave = changed && !linksInvalid && !uploading && !saving && role !== null;

  // A manager's action without a reason is not greyed out: the tap explains it under the field and focuses it.
  const needsReason = () => {
    if (!reasonMissing) return false;
    setReasonError(true);
    reasonRef.current?.focus();
    return true;
  };

  const submit = async () => {
    if (!canSave || needsReason()) return;
    setSaving(true);
    setError(null);
    setServerLinkErrors({});
    try {
      const next = await save.saveCard(manager ? { ...draft, reason: reasonText } : draft);
      setSlots({ photo: { status: 'idle' }, background: { status: 'idle' } });
      onSaved?.(next);
      success(t('feedback.saved'));
    } catch (e) {
      if (isApiProblem(e) && e.code === 'LINK_INVALID') {
        const marked: Record<string, boolean> = {};
        for (const f of e.fieldErrors) {
          const m = /^social_links\.(\d+)/.exec(f.field);
          const platform = m ? filledLinks[Number(m[1])] : undefined;
          if (platform) marked[platform] = true;
        }
        setServerLinkErrors(marked);
        if (Object.keys(marked).length === 0) setError(errorText(e));
      } else {
        setError(errorText(e));
      }
    } finally {
      setSaving(false);
    }
  };

  const runCert = async (call: () => Promise<unknown>) => {
    if (certBusy || needsReason()) return;
    setCertBusy(true);
    setCertError(null);
    try {
      await call();
    } catch (e) {
      setCertError(errorText(e));
    } finally {
      setCertBusy(false);
    }
  };

  const certificates = [...card.certificates].sort((a, b) => a.position - b.position);
  const certLocked = certBusy;
  const withReason = <T extends object>(b: T) => (manager ? { ...b, reason: reasonText } : b);

  const slotView = (name: SlotName) => {
    const slot = slots[name];
    const stored = name === 'photo' ? card.photo : card.background;
    const has = slot.status === 'removed' ? false : slot.status !== 'idle' || stored !== null;
    return (
      <View style={styles.section} key={name}>
        <Text variant="title">{t(name === 'photo' ? 'cardEdit.photo' : 'cardEdit.background')}</Text>
        {slot.status === 'ready' || slot.status === 'uploading' ? (
          <Image source={{ uri: slot.uri }} style={name === 'photo' ? styles.photo : styles.background} contentFit="cover" testID={`${name}-preview`} />
        ) : slot.status === 'idle' ? (
          <MediaImage
            media={stored}
            style={name === 'photo' ? styles.photo : styles.background}
            accessibilityLabel={t(name === 'photo' ? 'cardEdit.photo' : 'cardEdit.background')}
          />
        ) : null}
        {mediaLocked ? <Text variant="muted">{t('branch.mediaUnavailable')}</Text> : null}
        {slotErrors[name] ? <Banner kind="error" message={slotErrors[name]!} /> : null}
        <Button
          title={t(has ? 'media.replace' : 'media.pick')}
          variant="secondary"
          onPress={() => void pick(name)}
          disabled={mediaLocked || slot.status === 'uploading'}
          loading={slot.status === 'uploading'}
          testID={`${name}-pick`}
        />
        {has ? (
          <Button
            title={t('media.remove')}
            variant="secondary"
            onPress={() => {
              setSlotError(name, null);
              setSlot(name, { status: 'removed' });
            }}
            disabled={mediaLocked || slot.status === 'uploading'}
            testID={`${name}-remove`}
          />
        ) : null}
      </View>
    );
  };

  const showPhoneSwitch = !manager || card.phone_visible === true;

  return (
    <View style={styles.box}>
      {error ? <Banner kind="error" message={error} testID="card-error" /> : null}

      {slotView('photo')}
      {slotView('background')}

      <View style={styles.section}>
        <TextField
          label={t('cardEdit.bio')}
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={BIO_MAX}
          testID="bio-input"
        />
        <Text variant="muted">
          <Ltr>{`${bio.length}/${BIO_MAX}`}</Ltr>
        </Text>
      </View>

      {showPhoneSwitch ? (
        <View style={styles.section}>
          <View style={styles.row}>
            <Text style={styles.grow}>{t('cardEdit.showPhone')}</Text>
            <Switch
              testID="phone-switch"
              value={phone}
              onValueChange={setPhone}
              // A manager can only turn it off; once off it stays off until the owner turns it on.
              disabled={manager && !phone}
              accessibilityLabel={t('cardEdit.showPhone')}
            />
          </View>
          <Text variant="muted">{t('cardEdit.showPhoneHelp')}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text variant="title">{t('cardEdit.links')}</Text>
        {SOCIAL_PLATFORMS.map((p) => {
          const value = links[p] ?? '';
          const bad = (blurred[p] === true && !linkValid(p, value)) || serverLinkErrors[p] === true;
          return (
            <TextField
              key={p}
              label={t(`card.platform.${p}` as StringKey)}
              value={value}
              onChangeText={(v) => {
                setLinks((l) => ({ ...l, [p]: v }));
                setServerLinkErrors((s) => ({ ...s, [p]: false }));
                setBlurred((b) => ({ ...b, [p]: false }));
              }}
              onBlur={() => setBlurred((b) => ({ ...b, [p]: true }))}
              keyboardType="email-address"
              error={bad ? (serverLinkErrors[p] ? errorText('LINK_INVALID') : t('cardEdit.linkInvalid')) : undefined}
              testID={`link-${p}`}
            />
          );
        })}
      </View>

      <View style={styles.section}>
        <Text variant="title">{t('card.certificates')}</Text>
        {certError ? <Banner kind="error" message={certError} /> : null}
        {certificates.map((c, i) => (
          <View key={c.id} style={styles.cert} testID={`cert-${c.id}`}>
            {renaming?.id === c.id ? (
              <>
                <TextField
                  label={t('certificate.titleLabel')}
                  value={renaming.title}
                  onChangeText={(v) => setRenaming({ id: c.id, title: v })}
                  maxLength={120}
                  testID={`cert-rename-input-${c.id}`}
                />
                <Button
                  title={t('cardEdit.save')}
                  disabled={certLocked || renaming.title.trim() === ''}
                  onPress={() =>
                    void runCert(async () => {
                      await save.patchCertificate(c.id, withReason({ title: renaming.title.trim(), expected_version: c.version }));
                      setRenaming(null);
                      success(t('feedback.saved'));
                    })
                  }
                  testID={`cert-rename-save-${c.id}`}
                />
              </>
            ) : (
              <Text>{c.title}</Text>
            )}
            <View style={styles.row}>
              <Button
                title={t('certificate.moveUp')}
                variant="secondary"
                disabled={certLocked || i === 0}
                onPress={() => void runCert(() => save.patchCertificate(c.id, withReason({ position: c.position - 1, expected_version: c.version })))}
                testID={`cert-up-${c.id}`}
              />
              <Button
                title={t('certificate.moveDown')}
                variant="secondary"
                disabled={certLocked || i === certificates.length - 1}
                onPress={() => void runCert(() => save.patchCertificate(c.id, withReason({ position: c.position + 1, expected_version: c.version })))}
                testID={`cert-down-${c.id}`}
              />
            </View>
            <View style={styles.row}>
              <Button
                title={t('certificate.rename')}
                variant="secondary"
                disabled={certLocked}
                onPress={() => {
                  if (!needsReason()) setRenaming({ id: c.id, title: c.title });
                }}
                testID={`cert-rename-${c.id}`}
              />
              <Button
                title={t('certificate.remove')}
                variant="danger"
                disabled={certLocked}
                onPress={() => {
                  if (needsReason()) return;
                  Alert.alert(t('certificate.removeConfirm'), undefined, [
                    { text: t('common.cancel'), style: 'cancel' },
                    {
                      text: t('certificate.remove'),
                      style: 'destructive',
                      onPress: () =>
                        void runCert(async () => {
                          await save.removeCertificate(c.id, withReason({ expected_version: c.version }));
                          success(t('feedback.saved'));
                        }),
                    },
                  ]);
                }}
                testID={`cert-remove-${c.id}`}
              />
            </View>
          </View>
        ))}
        {adding ? (
          <CertificateEditor card={card} reason={manager ? reasonText : undefined} onDone={() => setAdding(false)} />
        ) : certificates.length < CERTIFICATES_MAX ? (
          <Button
            title={t('certificate.add')}
            variant="secondary"
            onPress={() => {
              if (!needsReason()) setAdding(true);
            }}
            disabled={mediaLocked || certLocked}
            testID="cert-add"
          />
        ) : null}
      </View>

      {manager ? (
        <TextField
          label={t('cardEdit.reason')}
          value={reason}
          onChangeText={(v) => {
            setReason(v);
            if (v.trim()) setReasonError(false);
          }}
          error={reasonError && reasonMissing ? t('common.reasonRequired') : undefined}
          inputRef={reasonRef}
          testID="reason-input"
        />
      ) : null}

      <Button title={t('cardEdit.save')} onPress={() => void submit()} disabled={!canSave} loading={saving} testID="card-save" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.l },
  section: { gap: space.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  grow: { flex: 1 },
  cert: { gap: space.s },
  photo: { width: 120, height: 120, borderRadius: 60 },
  background: { width: '100%', height: 140, borderRadius: 12 },
});
