import type { BranchGalleryBody, BranchInfo, MediaRef } from '@omni/api-contract';
import { PROFILE_LIMITS } from '@omni/booking-domain/profile';
import { useRef, useState } from 'react';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import type { Chosen } from '../../shared/bridge';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FileDrop } from '../ui/FileDrop';
import { RemoteImage } from '../ui/RemoteImage';
import { useMediaFailureText, useUpload } from '../ui/useUpload';
import { saveBranchGallery, type ActingRole } from './api';
import { useHeldTokens } from './useHeldTokens';
import './branchEdit.css';

// A stored picture carries its signed reference. One added in this dialog carries its prepared file and, once Save has
// uploaded it, its `media_id` (kept, so a retry after a failed save does not upload it again).
type Item = { key: string; media: MediaRef | null; chosen: Chosen | null; mediaId: string | null };

export type GalleryDialogProps = {
  branchId: string;
  role: ActingRole;
  info: BranchInfo;
  /** A VERSION_CONFLICT: re-read the branch page so the next press sends the new version; the input stays. */
  onConflict: () => void;
  onImageExpired: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Manager gallery editor (the phone's edit-gallery): up to `PROFILE_LIMITS.galleryMax` pictures; add by choosing or
 * dropping a file, remove, move earlier or later. New pictures are uploaded when Save is pressed, in order, and Save
 * then sends the whole ordered list. Nothing naming a picture that failed to upload is ever sent.
 */
export function GalleryDialog({ branchId, role, info, onConflict, onImageExpired, onDone, onClose }: GalleryDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const mediaText = useMediaFailureText();
  const { upload } = useUpload(role);
  const { hold, release } = useHeldTokens();
  const [items, setItems] = useState<Item[]>(() => info.gallery.map((m) => ({ key: m.media_id, media: m, chosen: null, mediaId: m.media_id })));
  const [uploading, setUploading] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<Failure | null>(null);
  const added = useRef(0);
  const working = useRef(false);

  const { submit, pending, failure, reset } = useSubmit<BranchGalleryBody, BranchInfo>(async (body, m) => {
    const r = await saveBranchGallery(branchId, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict();
    return r;
  });

  // While Storage cannot sign the files the stored gallery is unknown, so nothing may replace it (Review Focus 3 of plan 24).
  const locked = !info.media_complete;
  const busy = pending || uploading;
  const full = items.length >= PROFILE_LIMITS.galleryMax;
  const changed = items.map((i) => i.key).join('|') !== info.gallery.map((m) => m.media_id).join('|');

  const move = (index: number, by: -1 | 1) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });
  const add = (chosen: Chosen) => {
    if (items.length >= PROFILE_LIMITS.galleryMax) {
      release(chosen.file.token);
      return;
    }
    hold(chosen.file.token);
    setUploadFailure(null);
    setItems((list) => [...list, { key: `new-${added.current++}`, media: null, chosen, mediaId: null }]);
  };
  const removeItem = (item: Item) => {
    if (item.chosen) release(item.chosen.file.token);
    setItems((list) => list.filter((x) => x.key !== item.key));
  };

  const save = async () => {
    if (locked || !changed || working.current) return;
    working.current = true;
    try {
      const ids: string[] = [];
      for (const item of items) {
        if (item.mediaId !== null) {
          ids.push(item.mediaId);
          continue;
        }
        setUploading(true);
        setUploadFailure(null);
        try {
          const mediaId = await upload(item.chosen!.file, 'branch_gallery');
          ids.push(mediaId);
          setItems((list) => list.map((x) => (x.key === item.key ? { ...x, mediaId } : x)));
        } catch (e) {
          // The list stays as it was; the ones already uploaded keep their ids for the next press.
          setUploadFailure(typeof e === 'object' && e !== null && 'kind' in e ? (e as Failure) : { kind: 'other' });
          return;
        } finally {
          setUploading(false);
        }
      }
      const r = await submit({ media_ids: ids, expected_version: info.version });
      if (r?.ok) onDone();
    } finally {
      working.current = false;
    }
  };
  const close = () => {
    reset();
    onClose();
  };

  const shownText = uploadFailure ? mediaText(uploadFailure) : failure ? failureText(failure) : null;
  const label = t('branchEdit.gallery');
  return (
    <Dialog
      open
      size="wide"
      title={label}
      onClose={close}
      closeDisabled={busy}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" busy={busy} disabled={locked || !changed} onClick={() => void save()}>
            {t('branchEdit.save')}
          </Button>
        </>
      }
    >
      <div className="be-form">
        {locked ? <Banner tone="danger">{t('branch.mediaUnavailable')}</Banner> : null}
        {shownText ? <Banner tone="danger">{shownText}</Banner> : null}
        <ul className="be-gallery">
          {items.map((item, i) => (
            <li key={item.key} className="be-item" data-testid={`gallery-item-${item.key}`}>
              <div className="be-photo">
                {item.chosen ? (
                  item.chosen.file.thumbDataUrl ? <img src={item.chosen.file.thumbDataUrl} alt={`${label} ${i + 1}`} /> : null
                ) : (
                  <RemoteImage media={item.media} variant="small" keep alt={`${label} ${i + 1}`} fallback={null} onExpired={onImageExpired} />
                )}
              </div>
              <div className="be-item-actions">
                <Button data-testid={`gallery-earlier-${item.key}`} disabled={locked || busy || i === 0} onClick={() => move(i, -1)}>
                  {t('gallery.moveEarlier')}
                </Button>
                <Button data-testid={`gallery-later-${item.key}`} disabled={locked || busy || i === items.length - 1} onClick={() => move(i, 1)}>
                  {t('gallery.moveLater')}
                </Button>
                <Button data-testid={`gallery-remove-${item.key}`} disabled={locked || busy} onClick={() => removeItem(item)}>
                  {t('media.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {full ? (
          <p className="be-hint">{t('gallery.full')}</p>
        ) : (
          <FileDrop kind="photo" label={t('gallery.add')} disabled={locked || busy} onChosen={add} />
        )}
      </div>
    </Dialog>
  );
}
