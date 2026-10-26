import type { StaffCard } from '@omni/api-contract';
import { MEDIA_RULES } from '@omni/booking-domain/profile';
import type { StringKey } from '@omni/strings';
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { pickImage, pickPdf, resizeJpeg, type LocalFile } from '../media/ports';
import { LocalMediaError, prepareCertificateImage } from '../media/prepare';
import { uploadMedia } from '../media/upload';
import { PdfEngine } from '../pdf/PdfEngine';
import { usePdfPreview } from '../pdf/usePdfPreview';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { space } from '../theme/tokens';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { useCardSave } from './useCardSave';

const TITLE_MAX = 120;

type Chosen = { file: LocalFile; preview: LocalFile };

/**
 * Adds one certificate: choose a photo or a PDF, then a title. The file and its 800 px preview are uploaded only on
 * Save, so a failed upload leaves the choice in place and a retry reserves fresh uploads.
 */
export function CertificateEditor({
  card,
  reason,
  onDone,
}: {
  card: StaffCard;
  /** The manager's reason when editing someone else's card (sent with the add). */
  reason?: string;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const api = useApi();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const save = useCardSave(branchId, card.staff_id, role);
  const pdf = usePdfPreview();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messageFor = (e: unknown): string =>
    e instanceof LocalMediaError ? t(e.kind === 'pdfUnreadable' ? 'certificate.pdfUnreadable' : (`media.${e.kind}` as StringKey)) : errorText(e);

  const choose = async (make: () => Promise<Chosen | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await make();
      if (next) setChosen(next);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  const fromPhoto = () =>
    choose(async () => {
      const picked = await pickImage();
      if (!picked) return null;
      const file = await prepareCertificateImage(picked);
      return { file, preview: await resizeJpeg(file.uri, 800, 0.8) };
    });

  const fromPdf = () =>
    choose(async () => {
      const picked = await pickPdf();
      if (!picked) return null;
      if (picked.byteSize > MEDIA_RULES.certificate_file.maxBytes) throw new LocalMediaError('tooLarge');
      return { file: picked, preview: await pdf.render(picked) };
    });

  const trimmed = title.trim();
  const titleOk = trimmed.length >= 1 && trimmed.length <= TITLE_MAX;

  const submit = async () => {
    if (!chosen || !titleOk || busy || !role) return;
    setBusy(true);
    setError(null);
    try {
      const fileId = await uploadMedia(api, branchId, role, 'certificate_file', chosen.file);
      const previewId = await uploadMedia(api, branchId, role, 'certificate_preview', chosen.preview);
      await save.addCertificate({
        title: trimmed,
        file_media_id: fileId,
        preview_media_id: previewId,
        ...(reason ? { reason } : {}),
      });
      onDone();
      success(t('feedback.saved'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box}>
      {/* The hidden web view that draws PDF previews belongs to the screen that asks for them. */}
      <PdfEngine />
      {error ? <Banner kind="error" message={error} /> : null}
      {chosen ? (
        <>
          <Image source={{ uri: chosen.preview.uri }} style={styles.preview} contentFit="contain" testID="cert-preview" />
          <TextField
            label={t('certificate.titleLabel')}
            value={title}
            onChangeText={setTitle}
            maxLength={TITLE_MAX}
            testID="cert-title"
          />
          <Button title={t('cardEdit.save')} onPress={() => void submit()} disabled={!titleOk} loading={busy} testID="cert-save" />
        </>
      ) : (
        <>
          <Button title={t('certificate.fromPhoto')} variant="secondary" onPress={() => void fromPhoto()} disabled={busy} testID="cert-from-photo" />
          <Button title={t('certificate.fromPdf')} variant="secondary" onPress={() => void fromPdf()} disabled={busy} testID="cert-from-pdf" />
        </>
      )}
      <Button title={t('common.cancel')} variant="secondary" onPress={onDone} disabled={busy} testID="cert-cancel" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.m },
  preview: { width: '100%', height: 200, borderRadius: 12 },
});
