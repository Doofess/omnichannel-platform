import type { ActingRole } from '@omni/api-client';
import type { MediaPurpose } from '@omni/booking-domain/profile';
import { useCallback } from 'react';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useBridge, useLocale } from '../app/Providers';
import type { PreparedRef } from '../../shared/bridge';

/**
 * Uploads a prepared file and resolves its `media_id`; throws a `Failure` when the reserve or the PUT does not
 * work. A screen calls it only on Save (the phone's rule), so a cancelled form uploads nothing. Every call reserves
 * a fresh upload in main, so calling it again after a failure is safe.
 */
export function useUpload(role: ActingRole): { upload(ref: PreparedRef, purpose: MediaPurpose): Promise<string> } {
  const bridge = useBridge();
  const upload = useCallback(
    async (ref: PreparedRef, purpose: MediaPurpose): Promise<string> => {
      const result = await bridge.media.upload(ref.token, purpose, role);
      const failure = failureOf(result);
      if (failure) throw failure;
      return (result as { ok: true; data: { media_id: string } }).data.media_id;
    },
    [bridge, role],
  );
  return { upload };
}

/** The sentence for a failure of a file call: the phone's own text for a too-large or failed upload, else the usual. */
export function useMediaFailureText(): (f: Failure) => string {
  const { t } = useLocale();
  const generic = useFailureText();
  return (f) => {
    if (f.kind === 'problem' && f.code === 'MEDIA_TOO_LARGE') return t('media.tooLarge');
    if (f.kind === 'problem' && f.code === 'UPLOAD_FAILED') return t('media.uploadFailed');
    return generic(f);
  };
}
