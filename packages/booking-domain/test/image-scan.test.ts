import { describe, it, expect } from 'vitest';
import { scanImage } from '../src/image-scan.js';
import {
  ascii,
  concatBytes,
  jpegBytes,
  jpegSegment,
  pngBytes,
  pngChunk,
} from '../../../tests/integration/db/support/image-bytes.js';

const MALFORMED = { ok: false, reason: 'malformed' } as const;
const jpeg = (bytes: Uint8Array) => scanImage(bytes, 'image/jpeg');
const png = (bytes: Uint8Array) => scanImage(bytes, 'image/png');
const bytesOf = (...values: number[]) => Uint8Array.from(values);
const app = (marker: number, id: string, size = 8) =>
  ({ marker, payload: concatBytes([ascii(id), new Uint8Array(size)]) });
const filler = (length: number) => new Uint8Array(length).fill(1);

describe('JPEG scanner', () => {
  it('a JPEG with APP0 JFIF, APP2 ICC, APP14 Adobe, DQT, SOF0 640x480, DHT and SOS is ok with 640x480', () => {
    const file = jpegBytes({
      width: 640,
      height: 480,
      segments: [app(0xe2, 'ICC_PROFILE\0'), app(0xee, 'Adobe', 7)],
    });
    expect(jpeg(file)).toEqual({ ok: true, width: 640, height: 480 });
  });

  it.each([
    ['APP1 Exif', app(0xe1, 'Exif\0\0'), 'APP1'],
    ['APP1 XMP', app(0xe1, 'http://ns.adobe.com/xap/1.0/\0'), 'APP1'],
    ['APP13', app(0xed, 'Photoshop 3.0\0'), 'APP13'],
    ['COM', { marker: 0xfe, payload: ascii('hello') }, 'COM'],
  ])('APP1 Exif, APP1 XMP, APP13 and COM each give metadata with found APP1, APP1, APP13, COM (%s)', (_name, segment, found) => {
    expect(jpeg(jpegBytes({ segments: [segment] }))).toEqual({ ok: false, reason: 'metadata', found });
  });

  it.each([
    ['APP2 MPF', app(0xe2, 'MPF\0'), 'APP2'],
    ['APP0 JFXX', app(0xe0, 'JFXX\0'), 'APP0'],
    ['APP3', app(0xe3, 'META\0'), 'APP3'],
    ['APP15', app(0xef, 'anything'), 'APP15'],
  ])('an APP2 that is not ICC_PROFILE (MPF), an APP0 JFXX thumbnail, APP3 and APP15 are each found (%s)', (_name, segment, found) => {
    expect(jpeg(jpegBytes({ segments: [segment] }))).toEqual({ ok: false, reason: 'metadata', found });
  });

  it('a JFIF header with a thumbnail or extra bytes, and an Adobe segment of another size, are found', () => {
    // The builder's file starts SOI (2 bytes) + its plain JFIF segment (2 + 2 + 14 bytes).
    const rest = jpegBytes().subarray(20);
    const jfif = (tail: number[]) => concatBytes([ascii('JFIF\0'), bytesOf(1, 1, 0, 0, 1, 0, 1, ...tail)]);
    const withThumb = concatBytes([bytesOf(0xff, 0xd8), jpegSegment(0xe0, jfif([1, 1, 9, 9, 9])), rest]);
    const withExtra = concatBytes([bytesOf(0xff, 0xd8), jpegSegment(0xe0, jfif([0, 0, 9, 9, 9])), rest]);
    const plain = concatBytes([bytesOf(0xff, 0xd8), jpegSegment(0xe0, jfif([0, 0])), rest]);
    expect(jpeg(plain).ok).toBe(true);
    expect(jpeg(withThumb)).toEqual({ ok: false, reason: 'metadata', found: 'APP0' });
    expect(jpeg(withExtra)).toEqual({ ok: false, reason: 'metadata', found: 'APP0' });
    expect(jpeg(jpegBytes({ segments: [app(0xee, 'Adobe', 8)] }))).toEqual({ ok: false, reason: 'metadata', found: 'APP14' });
  });

  it.each([
    ['JPG7', 0xf7],
    ['DNL', 0xdc],
    ['DHP', 0xde],
    ['the reserved JPG', 0xc8],
    ['a reserved marker', 0x4f],
  ])('a segment under a marker a picture does not need is malformed (%s)', (_name, marker) => {
    expect(jpeg(jpegBytes({ segments: [{ marker, payload: ascii('hidden payload') }] }))).toEqual(MALFORMED);
  });

  it('a second frame header and a frame of zero height are malformed', () => {
    const frame = (width: number, height: number) => ({
      marker: 0xc0,
      payload: bytesOf(8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0),
    });
    expect(jpeg(jpegBytes({ segments: [frame(4000, 3000)] }))).toEqual(MALFORMED);
    expect(jpeg(jpegBytes({ height: 0 }))).toEqual(MALFORMED);
  });

  it('an allowed APPn whose payload is shorter than its identifier is refused', () => {
    const result = jpeg(jpegBytes({ segments: [{ marker: 0xe2, payload: ascii('ICC') }] }));
    expect(result).toEqual({ ok: false, reason: 'metadata', found: 'APP2' });
  });

  it('bytes after EOI are found as TRAILING', () => {
    expect(jpeg(jpegBytes({ trailing: bytesOf(0) }))).toEqual({ ok: false, reason: 'metadata', found: 'TRAILING' });
    expect(jpeg(jpegBytes({ trailing: ascii('hidden payload') }))).toEqual({
      ok: false,
      reason: 'metadata',
      found: 'TRAILING',
    });
  });

  it('APP1 after three 65,533-byte APP2 segments is found', () => {
    const icc = { marker: 0xe2, payload: concatBytes([ascii('ICC_PROFILE\0'), filler(65_533 - 12)]) };
    expect(icc.payload.length).toBe(65_533);
    const clean = jpegBytes({ segments: [icc, icc, icc] });
    expect(jpeg(clean)).toEqual({ ok: true, width: 64, height: 48 });
    const dirty = jpegBytes({ segments: [icc, icc, icc, app(0xe1, 'Exif\0\0')] });
    expect(jpeg(dirty)).toEqual({ ok: false, reason: 'metadata', found: 'APP1' });
  });

  it('fill bytes before a marker are skipped and APP1 after them is found', () => {
    const dirty = jpegBytes({ segments: [{ ...app(0xe1, 'Exif\0\0'), fill: 5 }] });
    expect(jpeg(dirty)).toEqual({ ok: false, reason: 'metadata', found: 'APP1' });
    const clean = jpegBytes({ segments: [{ ...app(0xe2, 'ICC_PROFILE\0'), fill: 5 }] });
    expect(jpeg(clean)).toEqual({ ok: true, width: 64, height: 48 });
  });

  it('a COM between the scans of a progressive JPEG is found', () => {
    const dirty = jpegBytes({ betweenScans: [{ marker: 0xfe, payload: ascii('note') }] });
    expect(jpeg(dirty)).toEqual({ ok: false, reason: 'metadata', found: 'COM' });
    const dirtyApp = jpegBytes({ betweenScans: [app(0xe1, 'Exif\0\0')] });
    expect(jpeg(dirtyApp)).toEqual({ ok: false, reason: 'metadata', found: 'APP1' });
  });

  it('tables between the scans of a progressive JPEG are fine', () => {
    const clean = jpegBytes({ betweenScans: [{ marker: 0xc4, payload: bytesOf(0, 1, ...new Array<number>(15).fill(0), 0) }] });
    expect(jpeg(clean)).toEqual({ ok: true, width: 64, height: 48 });
  });

  it('FF 00 and restart markers inside the entropy data are not taken for markers', () => {
    const entropy = bytesOf(0x12, 0xff, 0x00, 0xe1, 0x00, 0x02, 0xff, 0xd0, 0x56, 0xff, 0xff, 0x00, 0xff, 0xd7, 0xfe, 0x01);
    expect(jpeg(jpegBytes({ entropy }))).toEqual({ ok: true, width: 64, height: 48 });
    // The same bytes in the second scan of a progressive file.
    const progressive = jpegBytes({ entropy, betweenScans: [{ marker: 0xdd, payload: bytesOf(0, 4) }] });
    expect(jpeg(progressive)).toEqual({ ok: true, width: 64, height: 48 });
  });

  it('a marker inside the entropy data that is not a restart is handled as a marker', () => {
    const entropy = bytesOf(0x12, 0xff, 0xfe, 0x00, 0x04, 0x61, 0x62);
    expect(jpeg(jpegBytes({ entropy }))).toEqual({ ok: false, reason: 'metadata', found: 'COM' });
  });

  describe('malformed input', () => {
    const valid = jpegBytes();
    const soi = bytesOf(0xff, 0xd8);
    const sofPayload = bytesOf(8, 0, 48, 0, 64, 1, 1, 0x11, 0);
    const sosPayload = bytesOf(1, 1, 0, 0, 63, 0);
    const cases: [string, Uint8Array][] = [
      ['no SOI', valid.subarray(2)],
      ['SOI with a wrong second byte', bytesOf(0xff, 0xd9, 0xff, 0xd9)],
      ['a length of 0', concatBytes([soi, bytesOf(0xff, 0xdb, 0, 0), valid.subarray(2)])],
      ['a length of 1', concatBytes([soi, bytesOf(0xff, 0xdb, 0, 1), valid.subarray(2)])],
      ['a length past the end', concatBytes([soi, bytesOf(0xff, 0xdb, 0xff, 0xff, 1, 2, 3)])],
      ['EOI before SOS', concatBytes([soi, jpegSegment(0xc0, sofPayload), bytesOf(0xff, 0xd9)])],
      ['no SOS', concatBytes([soi, jpegSegment(0xc0, sofPayload)])],
      ['a non-FF byte at a marker position', concatBytes([soi, bytesOf(0x00, 0xdb, 0, 2)])],
      ['a non-FF byte after a segment', concatBytes([soi, jpegSegment(0xdb, bytesOf(0)), bytesOf(0x12, 0x34)])],
      ['a second SOI', concatBytes([soi, bytesOf(0xff, 0xd8)])],
      ['an FF 00 at a marker position', concatBytes([soi, bytesOf(0xff, 0x00, 0, 2)])],
      ['no SOF before EOI', concatBytes([soi, jpegSegment(0xda, sosPayload), bytesOf(0x12, 0xff, 0xd9)])],
      ['a SOF that is too short', concatBytes([soi, jpegSegment(0xc0, bytesOf(8, 0)), jpegSegment(0xda, sosPayload), bytesOf(0xff, 0xd9)])],
      ['entropy data that never ends', concatBytes([soi, jpegSegment(0xc0, sofPayload), jpegSegment(0xda, sosPayload), bytesOf(0x12, 0x34)])],
      ['0 bytes', new Uint8Array(0)],
      ['1 byte', bytesOf(0xff)],
    ];
    it.each(cases)('%s', (_name, bytes) => {
      expect(jpeg(bytes)).toEqual(MALFORMED);
    });
  });

  it('a file of only FF bytes and a file of FF D8 followed by FF bytes are malformed and return', () => {
    expect(jpeg(new Uint8Array(1000).fill(0xff))).toEqual(MALFORMED);
    const afterSoi = new Uint8Array(1_000_000).fill(0xff);
    afterSoi[1] = 0xd8;
    expect(jpeg(afterSoi)).toEqual(MALFORMED);
    // The same inside entropy data, where a run of FF bytes is fill.
    const inScan = concatBytes([jpegBytes().subarray(0, -2), new Uint8Array(1_000_000).fill(0xff)]);
    expect(jpeg(inScan)).toEqual(MALFORMED);
  });

  it('a 10 MiB JPEG scans in under one second', () => {
    const file = jpegBytes({ size: 10 * 1024 * 1024 });
    expect(file.length).toBe(10 * 1024 * 1024);
    const started = performance.now();
    const result = jpeg(file);
    const elapsed = performance.now() - started;
    expect(result).toEqual({ ok: true, width: 64, height: 48 });
    expect(elapsed).toBeLessThan(1000);
  });

  it('wrong content type for the bytes is malformed', () => {
    expect(png(jpegBytes())).toEqual(MALFORMED);
    expect(jpeg(pngBytes())).toEqual(MALFORMED);
  });
});

describe('PNG scanner', () => {
  it('a PNG with IHDR 300x200, PLTE, IDAT and IEND is ok with 300x200', () => {
    const file = pngBytes({ width: 300, height: 200, earlyChunks: [{ type: 'PLTE', data: new Uint8Array(6) }] });
    expect(png(file)).toEqual({ ok: true, width: 300, height: 200 });
  });

  it.each(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'prVt'])(
    'eXIf, tEXt, zTXt, iTXt, tIME and a private chunk (prVt) are each found (%s)',
    (type) => {
      const file = pngBytes({ chunks: [{ type, data: filler(7) }] });
      expect(png(file)).toEqual({ ok: false, reason: 'metadata', found: type });
    },
  );

  it('a PNG with tRNS, gAMA, cHRM, sRGB, iCCP, sBIT, bKGD, pHYs and cICP is ok', () => {
    const chunks = ['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'cICP'].map((type) => ({
      type,
      data: filler(1),
    }));
    expect(png(pngBytes({ chunks }))).toEqual({ ok: true, width: 64, height: 48 });
  });

  it.each([
    ['gAMA', 5],
    ['cHRM', 33],
    ['sRGB', 2],
    ['sBIT', 5],
    ['bKGD', 7],
    ['pHYs', 10],
    ['cICP', 5],
    ['tRNS', 257],
  ])('a fixed-size chunk longer than the format allows is malformed (%s, %i bytes)', (type, length) => {
    expect(png(pngBytes({ chunks: [{ type, data: filler(length) }] }))).toEqual(MALFORMED);
  });

  it('a palette over 768 bytes, a second IHDR, an IEND that carries data and a zero width are malformed', () => {
    expect(png(pngBytes({ earlyChunks: [{ type: 'PLTE', data: filler(771) }] }))).toEqual(MALFORMED);
    expect(png(pngBytes({ chunks: [{ type: 'IHDR', data: filler(13) }] }))).toEqual(MALFORMED);
    const clean = pngBytes();
    const withoutEnd = clean.subarray(0, clean.length - 12);
    expect(png(concatBytes([withoutEnd, pngChunk('IEND', ascii('hidden'))]))).toEqual(MALFORMED);
    expect(png(pngBytes({ width: 0 }))).toEqual(MALFORMED);
  });

  it('bytes after IEND are found as TRAILING', () => {
    expect(png(pngBytes({ trailing: bytesOf(0) }))).toEqual({ ok: false, reason: 'metadata', found: 'TRAILING' });
  });

  it('tEXt after a 4 MiB IDAT is found', () => {
    const big = 4 * 1024 * 1024;
    const clean = pngBytes({ size: big + 100 });
    expect(png(clean)).toEqual({ ok: true, width: 64, height: 48 });
    const dirty = pngBytes({ size: big + 100, chunks: [{ type: 'tEXt', data: ascii('Comment\0hi') }] });
    expect(dirty.length).toBe(big + 100);
    expect(png(dirty)).toEqual({ ok: false, reason: 'metadata', found: 'tEXt' });
  });

  describe('malformed input', () => {
    const valid = pngBytes();
    const signature = valid.subarray(0, 8);
    const ihdrData = bytesOf(0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0);
    const iend = pngChunk('IEND', new Uint8Array(0));
    const cases: [string, Uint8Array][] = [
      ['no signature', valid.subarray(8)],
      ['a signature with a wrong byte', concatBytes([bytesOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b), valid.subarray(8)])],
      ['first chunk not IHDR', concatBytes([signature, pngChunk('IDAT', bytesOf(1, 2)), iend])],
      ['IHDR of the wrong length', concatBytes([signature, pngChunk('IHDR', bytesOf(0, 0, 0, 8)), iend])],
      [
        'a length of 0x80000000',
        concatBytes([signature, pngChunk('IHDR', ihdrData), bytesOf(0x80, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 1, 2, 3, 4), iend]),
      ],
      [
        'a type with a non-letter',
        concatBytes([signature, pngChunk('IHDR', ihdrData), pngChunk('ID4T', bytesOf(1, 2)), iend]),
      ],
      ['a type with a NUL byte', concatBytes([signature, pngChunk('IHDR', ihdrData), pngChunk('ID\0T', bytesOf(1)), iend])],
      ['no IEND', concatBytes([signature, pngChunk('IHDR', ihdrData), pngChunk('IDAT', bytesOf(1, 2))])],
      ['a cut inside the CRC', valid.subarray(0, valid.length - 2)],
      ['a length past the end', concatBytes([signature, pngChunk('IHDR', ihdrData), bytesOf(0, 0, 1, 0, 0x49, 0x44, 0x41, 0x54, 1, 2)])],
      ['0 bytes', new Uint8Array(0)],
      ['1 byte', bytesOf(0x89)],
    ];
    it.each(cases)('%s', (_name, bytes) => {
      expect(png(bytes)).toEqual(MALFORMED);
    });
  });
});

describe('every prefix', () => {
  it('every proper prefix of a valid JPEG and PNG is malformed and never throws', () => {
    const cases: [Uint8Array, 'image/jpeg' | 'image/png'][] = [
      [jpegBytes(), 'image/jpeg'],
      [jpegBytes({ betweenScans: [{ marker: 0xdd, payload: bytesOf(0, 4) }], entropy: bytesOf(1, 0xff, 0, 0xff, 0xd0, 2) }), 'image/jpeg'],
      [pngBytes({ earlyChunks: [{ type: 'PLTE', data: new Uint8Array(6) }], chunks: [{ type: 'gAMA', data: filler(4) }] }), 'image/png'],
    ];
    for (const [file, type] of cases) {
      expect(scanImage(file, type)).toEqual({ ok: true, width: 64, height: 48 });
      for (let length = 0; length < file.length; length += 1) {
        expect(scanImage(file.subarray(0, length), type)).toEqual(MALFORMED);
      }
    }
  });
});
