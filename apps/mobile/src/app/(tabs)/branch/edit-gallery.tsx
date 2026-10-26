import type { BranchInfo, MediaRef } from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../../../auth/errors';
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

const GALLERY_MAX = 8;

// A stored photo carries its signed reference; a photo added in this session shows the local file instead.
type Item = { id: string; media: MediaRef | null; uri?: string };

/** Manager gallery editor: up to 8 photos, add, remove, move earlier/later; Save sends the whole ordered list. */
export default function EditGallery() {
  return <EditShell>{(info, branchId) => <GalleryForm info={info} branchId={branchId} />}</EditShell>;
}

function GalleryForm({ info, branchId }: { info: BranchInfo; branchId: string }) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const api = useApi();
  const { role } = useActingRole();
  const save = useBranchSave(branchId, role);

  const [items, setItems] = useState<Item[]>(() => info.gallery.map((m) => ({ id: m.media_id, media: m })));
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // While Storage cannot sign the files the stored gallery is unknown, so nothing may replace it (review focus 3).
  const locked = !info.media_complete;
  const ids = items.map((i) => i.id);
  const changed = ids.join('|') !== info.gallery.map((m) => m.media_id).join('|');
  const canSave = !locked && changed && !uploading && !saving && role !== null;

  const move = (index: number, by: -1 | 1) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  const add = async () => {
    if (!role || locked || uploading || items.length >= GALLERY_MAX) return;
    const picked = await pickImage();
    if (!picked) return;
    setError(null);
    setUploading(true);
    try {
      const prepared = await preparePhoto(picked);
      const id = await uploadMedia(api, branchId, role, 'branch_gallery', prepared);
      setItems((list) => [...list, { id, media: null, uri: prepared.uri }]);
    } catch (e) {
      // The grid stays as it was and nothing naming the failed id is ever sent.
      setError(e instanceof LocalMediaError ? t(`media.${e.kind}` as StringKey) : errorText(e));
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await save.saveGallery({ media_ids: ids, expected_version: info.version });
      setSaved(true);
      success(t('feedback.saved'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.box}>
      <Text variant="title">{t('branchEdit.gallery')}</Text>
      {locked ? <Banner kind="error" message={t('branch.mediaUnavailable')} /> : null}
      {error ? <Banner kind="error" message={error} testID="gallery-error" /> : null}
      {saved ? <Banner kind="success" message={t('branchEdit.saved')} testID="gallery-saved" /> : null}

      {items.map((item, i) => (
        <View key={item.id} style={styles.item} testID={`gallery-item-${item.id}`}>
          {item.uri ? (
            <Image source={{ uri: item.uri }} style={styles.photo} contentFit="cover" />
          ) : (
            <MediaImage media={item.media} style={styles.photo} accessibilityLabel={t('branchEdit.gallery')} />
          )}
          <View style={styles.row}>
            <Button
              title={t('gallery.moveEarlier')}
              variant="secondary"
              onPress={() => move(i, -1)}
              disabled={locked || i === 0}
              testID={`gallery-earlier-${item.id}`}
            />
            <Button
              title={t('gallery.moveLater')}
              variant="secondary"
              onPress={() => move(i, 1)}
              disabled={locked || i === items.length - 1}
              testID={`gallery-later-${item.id}`}
            />
            <Button
              title={t('media.remove')}
              variant="secondary"
              onPress={() => setItems((list) => list.filter((x) => x.id !== item.id))}
              disabled={locked}
              testID={`gallery-remove-${item.id}`}
            />
          </View>
        </View>
      ))}

      {items.length >= GALLERY_MAX ? (
        <Text variant="muted">{t('gallery.full')}</Text>
      ) : (
        <Button
          title={t('gallery.add')}
          variant="secondary"
          onPress={() => void add()}
          disabled={locked || uploading}
          loading={uploading}
          testID="gallery-add"
        />
      )}

      <Button title={t('branchEdit.save')} onPress={() => void submit()} disabled={!canSave} loading={saving} testID="gallery-save" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.l },
  item: { gap: space.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  photo: { width: '100%', height: 140, borderRadius: 12 },
});
