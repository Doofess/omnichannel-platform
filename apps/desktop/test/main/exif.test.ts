import { describe, expect, it } from 'vitest';
import { orientBitmap, readOrientation, type Raster } from '../../src/main/exif';

/** A JPEG head with one APP1 Exif segment holding an Orientation tag (plus an unrelated tag first), then EOI. */
function jpeg(orientation: number, opts: { little?: boolean; tagType?: number; cut?: number } = {}): Uint8Array {
  const little = opts.little ?? false;
  const u16 = (n: number) => (little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff]);
  const u32 = (n: number) => (little ? [n & 0xff, (n >> 8) & 0xff, 0, 0] : [0, 0, (n >> 8) & 0xff, n & 0xff]);
  const entry = (tag: number, type: number, value: number) => [...u16(tag), ...u16(type), ...u32(1), ...u16(value), 0, 0];
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(0x002a),
    ...u32(8),
    ...u16(2),
    ...entry(0x010f, 3, 7),
    ...entry(0x0112, opts.tagType ?? 3, orientation),
    ...u32(0),
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const all = [0xff, 0xd8, 0xff, 0xe1, ...[(body.length + 2) >> 8, (body.length + 2) & 0xff], ...body, 0xff, 0xd9];
  return Uint8Array.from(opts.cut === undefined ? all : all.slice(0, opts.cut));
}

describe('readOrientation', () => {
  it.each([1, 3, 6, 8])('reads orientation %i, big- and little-endian', (n) => {
    expect(readOrientation(jpeg(n))).toBe(n);
    expect(readOrientation(jpeg(n, { little: true }))).toBe(n);
  });

  it('returns 1 when there is no APP1', () => {
    expect(readOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xd9]))).toBe(1);
  });

  it('returns 1 for a PNG, an empty array and a lone SOI', () => {
    expect(readOrientation(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(1);
    expect(readOrientation(new Uint8Array())).toBe(1);
    expect(readOrientation(Uint8Array.from([0xff, 0xd8]))).toBe(1);
  });

  it('returns 1 for a truncated APP1, at every cut length', () => {
    const full = jpeg(6);
    for (let cut = 0; cut < full.length - 2; cut++) {
      const out = readOrientation(full.subarray(0, cut));
      // Cut before the tag value is whole: 1. (Cut after it, the value is readable.)
      if (cut < 4 + 2 + 6 + 8 + 2 + 12 + 8 + 2) expect(out).toBe(1);
      else expect([1, 6]).toContain(out);
    }
  });

  it('returns 1 for a value outside 1 to 8 and for a tag of the wrong type', () => {
    expect(readOrientation(jpeg(0))).toBe(1);
    expect(readOrientation(jpeg(9))).toBe(1);
    expect(readOrientation(jpeg(6, { tagType: 4 }))).toBe(1);
  });
});

describe('orientBitmap', () => {
  // 2 wide, 3 tall; pixel n is [n, n, n, 255].
  const src = (): Raster => ({ width: 2, height: 3, data: Uint8Array.from([1, 2, 3, 4, 5, 6].flatMap((n) => [n, n, n, 255])) });
  const ids = (r: Raster) => Array.from({ length: r.data.length / 4 }, (_, i) => r.data[i * 4]);

  it.each([
    [1, 2, 3, [1, 2, 3, 4, 5, 6]],
    [2, 2, 3, [2, 1, 4, 3, 6, 5]],
    [3, 2, 3, [6, 5, 4, 3, 2, 1]],
    [4, 2, 3, [5, 6, 3, 4, 1, 2]],
    [5, 3, 2, [1, 3, 5, 2, 4, 6]],
    [6, 3, 2, [5, 3, 1, 6, 4, 2]],
    [7, 3, 2, [6, 4, 2, 5, 3, 1]],
    [8, 3, 2, [2, 4, 6, 1, 3, 5]],
  ])('orientation %i gives %i x %i with the pixels %j', (o, w, h, pixels) => {
    const out = orientBitmap(src(), o);
    expect([out.width, out.height]).toEqual([w, h]);
    expect(ids(out)).toEqual(pixels);
    expect(out.data.length).toBe(24);
    // Every pixel keeps its four bytes together.
    expect(Array.from(out.data.subarray(0, 4))).toEqual([pixels[0], pixels[0], pixels[0], 255]);
  });

  it('returns the same raster for 1 and for a value it does not know', () => {
    const r = src();
    expect(orientBitmap(r, 1)).toBe(r);
    expect(orientBitmap(r, 9)).toBe(r);
  });
});
