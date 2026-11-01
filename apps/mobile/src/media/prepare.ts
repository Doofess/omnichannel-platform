import { MEDIA_RULES } from '@omni/booking-domain/profile';
import { resizeJpeg, type LocalFile } from './ports';

export type { LocalFile } from './ports';

// The plan 16 limits, from the domain's dependency-free profile module (its index pulls in the Temporal polyfill).
const PHOTO_MAX_BYTES = MEDIA_RULES.staff_photo.maxBytes;
const CERTIFICATE_MAX_BYTES = MEDIA_RULES.certificate_file.maxBytes;

export class LocalMediaError extends Error {
  constructor(readonly kind: 'tooLarge' | 'uploadFailed' | 'pdfUnreadable') {
    super(kind);
    this.name = 'LocalMediaError';
  }
}

/** Photos and backgrounds: 2000 px, JPEG 0.8, one more try at 0.6 when still over the cap (Ruling 8). */
export async function preparePhoto(file: LocalFile): Promise<LocalFile> {
  const cap = PHOTO_MAX_BYTES;
  const first = await resizeJpeg(file.uri, 2000, 0.8);
  if (first.byteSize <= cap) return first;
  const second = await resizeJpeg(file.uri, 2000, 0.6);
  if (second.byteSize <= cap) return second;
  throw new LocalMediaError('tooLarge');
}

/** Image certificates: 3000 px, JPEG 0.85, 10 MiB cap (Ruling 8). */
export async function prepareCertificateImage(file: LocalFile): Promise<LocalFile> {
  const out = await resizeJpeg(file.uri, 3000, 0.85);
  if (out.byteSize > CERTIFICATE_MAX_BYTES) throw new LocalMediaError('tooLarge');
  return out;
}
