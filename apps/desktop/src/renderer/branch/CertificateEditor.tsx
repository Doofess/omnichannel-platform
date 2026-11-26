import type { ActingRole } from '@omni/api-client';
import { PROFILE_LIMITS } from '@omni/booking-domain/profile';
import { useRef, useState } from 'react';
import type { Chosen, PreparedRef } from '../../shared/bridge';
import { failureOf, type Failure } from '../app/failure';
import { useBridge, useT } from '../app/Providers';
import { PdfUnreadableError, renderPdfPage1 } from '../pdf/renderPreview';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { FileDrop } from '../ui/FileDrop';
import { TextField } from '../ui/TextField';
import { useMediaFailureText, useUpload } from '../ui/useUpload';
import type { CardSave } from './useCardSave';

type Picked = { file: PreparedRef; preview: PreparedRef; thumb: string | null };

/**
 * Adds one certificate (the phone's `CertificateEditor`): choose a photo or a PDF, then a title. A PDF's page 1 is drawn
 * here and prepared as the preview. The file and its preview are uploaded only on Save, so a failed upload leaves the
 * choice in place and a retry uploads only what did not finish.
 */
export function CertificateEditor({
  role,
  save,
  reason,
  onDone,
}: {
  role: ActingRole;
  save: CardSave;
  /** The manager's reason when editing someone else's card (sent with the add). */
  reason?: string | undefined;
  onDone: () => void;
}) {
  const t = useT();
  const bridge = useBridge();
  const { upload } = useUpload(role);
  const failureText = useMediaFailureText();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [title, setTitle] = useState('');
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pdfBad, setPdfBad] = useState(false);
  const busy = useRef(false);
  // The media ids of the uploaded file and preview, so a Save retried after a network failure sends the same body (and the
  // same Idempotency-Key). Cleared when the chosen file changes.
  const uploaded = useRef<{ file?: string; preview?: string }>({});

  const forget = (...refs: (PreparedRef | null)[]) => {
    for (const r of refs) if (r) void bridge.media.discard(r.token);
  };

  async function onChosen(chosen: Chosen) {
    setFailure(null);
    setPdfBad(false);
    if (!chosen.pdf) {
      if (!chosen.preview) return setFailure({ kind: 'other' });
      forget(picked?.file ?? null, picked?.preview ?? null);
      uploaded.current = {};
      return setPicked({ file: chosen.file, preview: chosen.preview, thumb: chosen.file.thumbDataUrl });
    }
    setWorking(true);
    try {
      const page = await renderPdfPage1(chosen.pdf);
      const made = await bridge.media.fromBytes('preview', page);
      const f = failureOf(made);
      if (f || !made.ok) {
        forget(chosen.file);
        return setFailure(f ?? { kind: 'other' });
      }
      forget(picked?.file ?? null, picked?.preview ?? null);
      uploaded.current = {};
      setPicked({ file: chosen.file, preview: made.data.file, thumb: made.data.file.thumbDataUrl });
    } catch (e) {
      forget(chosen.file);
      if (e instanceof PdfUnreadableError) setPdfBad(true);
      else setFailure({ kind: 'other' });
    } finally {
      setWorking(false);
    }
  }

  const trimmed = title.trim();
  const titleOk = trimmed.length >= 1 && trimmed.length <= PROFILE_LIMITS.certificateTitleMax;

  async function submit() {
    if (!picked || !titleOk || busy.current) return;
    busy.current = true;
    setWorking(true);
    setFailure(null);
    try {
      let fileId: string;
      let previewId: string;
      try {
        fileId = uploaded.current.file ??= await upload(picked.file, 'certificate_file');
        previewId = uploaded.current.preview ??= await upload(picked.preview, 'certificate_preview');
      } catch (e) {
        return setFailure(e as Failure);
      }
      const r = await save.add.submit({
        title: trimmed,
        file_media_id: fileId,
        preview_media_id: previewId,
        ...(reason ? { reason } : {}),
      });
      if (r?.ok) onDone();
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  const shown = failure ?? save.add.failure;
  return (
    <div className="ce-addcert">
      {pdfBad ? <Banner tone="danger">{t('certificate.pdfUnreadable')}</Banner> : null}
      {shown ? <Banner tone="danger">{failureText(shown)}</Banner> : null}
      {picked ? (
        <>
          {picked.thumb ? <img className="ce-certpreview" data-testid="cert-preview" src={picked.thumb} alt="" /> : null}
          <TextField
            label={t('certificate.titleLabel')}
            required
            value={title}
            maxLength={PROFILE_LIMITS.certificateTitleMax}
            data-testid="cert-title"
            onChange={(e) => setTitle(e.target.value)}
          />
        </>
      ) : null}
      <FileDrop required kind="certificate" label={t('certificate.title')} onChosen={(c) => void onChosen(c)} disabled={working} />
      <div className="ce-row">
        {picked ? (
          <Button variant="primary" icon="save" busy={working} disabled={!titleOk} onClick={() => void submit()} data-testid="cert-save">
            {t('cardEdit.save')}
          </Button>
        ) : null}
        <Button
          variant="quiet"
          disabled={working}
          onClick={() => {
            forget(picked?.file ?? null, picked?.preview ?? null);
            onDone();
          }}
          data-testid="cert-cancel"
        >
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}
