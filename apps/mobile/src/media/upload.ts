import type { ActingRole, createApiClient } from '@omni/api-client';
import type { MediaPurpose } from '@omni/booking-domain';
import { LocalMediaError } from './prepare';
import { putFile, type LocalFile } from './ports';

type Api = Pick<ReturnType<typeof createApiClient>, 'reserveUpload'>;

/**
 * Reserves a signed upload URL, then PUTs the file. Every call reserves a fresh URL, so a retry after a failure never
 * reuses an old one. A reserve failure surfaces as the API error itself; a failed PUT is `uploadFailed`.
 */
export async function uploadMedia(
  api: Api,
  branchId: string,
  role: ActingRole,
  purpose: MediaPurpose,
  file: LocalFile,
): Promise<string> {
  const reserved = await api.reserveUpload(
    branchId,
    { purpose, content_type: file.mimeType, byte_size: file.byteSize },
    role,
  );
  let status: number;
  try {
    status = await putFile(reserved.upload_url, file);
  } catch {
    throw new LocalMediaError('uploadFailed');
  }
  if (status < 200 || status > 299) throw new LocalMediaError('uploadFailed');
  return reserved.media_id;
}
