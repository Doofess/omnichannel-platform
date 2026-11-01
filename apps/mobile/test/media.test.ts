import { LocalMediaError, prepareCertificateImage, preparePhoto } from '../src/media/prepare';
import * as ports from '../src/media/ports';
import { uploadMedia } from '../src/media/upload';

jest.mock('../src/media/ports', () => ({
  pickImage: jest.fn(),
  pickPdf: jest.fn(),
  resizeJpeg: jest.fn(),
  writeBase64Jpeg: jest.fn(),
  putFile: jest.fn(),
}));

const MiB = 1024 * 1024;
const resizeJpeg = ports.resizeJpeg as jest.Mock;
const putFile = ports.putFile as jest.Mock;
const jpeg = (byteSize: number, uri = 'file:///out.jpg') => ({ uri, mimeType: 'image/jpeg' as const, byteSize });
const picked = { uri: 'file:///in.png', mimeType: 'image/png' as const, byteSize: 9 * MiB, width: 4000, height: 3000 };

beforeEach(() => jest.resetAllMocks());

describe('prepare', () => {
  it('preparePhoto resizes to 2000 px at 0.8', async () => {
    resizeJpeg.mockResolvedValue(jpeg(2 * MiB));
    await expect(preparePhoto(picked)).resolves.toEqual(jpeg(2 * MiB));
    expect(resizeJpeg).toHaveBeenCalledTimes(1);
    expect(resizeJpeg).toHaveBeenCalledWith(picked.uri, 2000, 0.8);
  });

  it('preparePhoto retries at 0.6 when over 5 MiB, then throws tooLarge', async () => {
    resizeJpeg.mockResolvedValueOnce(jpeg(5 * MiB + 1)).mockResolvedValueOnce(jpeg(4 * MiB));
    await expect(preparePhoto(picked)).resolves.toEqual(jpeg(4 * MiB));
    expect(resizeJpeg).toHaveBeenNthCalledWith(2, picked.uri, 2000, 0.6);

    resizeJpeg.mockReset();
    resizeJpeg.mockResolvedValue(jpeg(6 * MiB));
    const err = await preparePhoto(picked).catch((e) => e);
    expect(err).toBeInstanceOf(LocalMediaError);
    expect(err.kind).toBe('tooLarge');
    expect(resizeJpeg).toHaveBeenCalledTimes(2);
  });

  it('prepareCertificateImage uses 3000 px at 0.85 with a 10 MiB cap', async () => {
    resizeJpeg.mockResolvedValue(jpeg(10 * MiB));
    await expect(prepareCertificateImage(picked)).resolves.toEqual(jpeg(10 * MiB));
    expect(resizeJpeg).toHaveBeenCalledWith(picked.uri, 3000, 0.85);

    resizeJpeg.mockResolvedValue(jpeg(10 * MiB + 1));
    await expect(prepareCertificateImage(picked)).rejects.toMatchObject({ kind: 'tooLarge' });
  });
});

describe('uploadMedia', () => {
  const api = { reserveUpload: jest.fn() };
  const file = jpeg(1234);
  const reserved = (n: number) => ({ media_id: `m${n}`, upload_url: `https://storage.test/u${n}`, expires_at: 'x' });
  beforeEach(() => api.reserveUpload.mockReset());

  it('uploadMedia reserves then PUTs and returns media_id', async () => {
    api.reserveUpload.mockResolvedValue(reserved(1));
    putFile.mockResolvedValue(200);
    await expect(uploadMedia(api, 'b1', 'manager', 'staff_photo', file)).resolves.toBe('m1');
    expect(api.reserveUpload).toHaveBeenCalledWith(
      'b1',
      { purpose: 'staff_photo', content_type: 'image/jpeg', byte_size: 1234 },
      'manager',
    );
    expect(putFile).toHaveBeenCalledWith('https://storage.test/u1', file);
  });

  it('uploadMedia maps PUT 403 to uploadFailed', async () => {
    api.reserveUpload.mockResolvedValue(reserved(1));
    putFile.mockResolvedValue(403);
    await expect(uploadMedia(api, 'b1', 'manager', 'staff_photo', file)).rejects.toMatchObject({
      name: 'LocalMediaError',
      kind: 'uploadFailed',
    });
  });

  it('uploadMedia maps a thrown network error to uploadFailed', async () => {
    api.reserveUpload.mockResolvedValue(reserved(1));
    putFile.mockRejectedValue(new Error('Network request failed'));
    await expect(uploadMedia(api, 'b1', 'manager', 'staff_photo', file)).rejects.toMatchObject({ kind: 'uploadFailed' });
  });

  it('a second upload after a failure reserves a fresh URL', async () => {
    api.reserveUpload.mockResolvedValueOnce(reserved(1)).mockResolvedValueOnce(reserved(2));
    putFile.mockResolvedValueOnce(500).mockResolvedValueOnce(200);
    await expect(uploadMedia(api, 'b1', 'manager', 'staff_photo', file)).rejects.toBeInstanceOf(LocalMediaError);
    await expect(uploadMedia(api, 'b1', 'manager', 'staff_photo', file)).resolves.toBe('m2');
    expect(api.reserveUpload).toHaveBeenCalledTimes(2);
    expect(putFile).toHaveBeenLastCalledWith('https://storage.test/u2', file);
  });
});

describe('shared profile rules', () => {
  it('the domain profile rules load in the app without the Temporal polyfill', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const profile = require('@omni/booking-domain/profile') as typeof import('@omni/booking-domain/profile');
    expect(profile.MEDIA_RULES.staff_photo.maxBytes).toBe(5 * 1024 * 1024);
    expect(profile.normalizeSocialLink('instagram', 'https://www.instagram.com/gym').ok).toBe(true);
  });
});
