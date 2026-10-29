/** A BGRA picture: 4 bytes a pixel, row by row. */
export interface Raster {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * The EXIF Orientation (1 to 8) of a JPEG, read from its APP1 segment; 1 when there is none, or when the bytes are
 * not a JPEG, are cut short, or hold a value or tag type that is not valid. Pure, and it reads only the headers.
 */
export function readOrientation(bytes: Uint8Array): number {
  const n = bytes.byteLength;
  const b = (p: number) => bytes[p] ?? 0;
  if (n < 4 || b(0) !== 0xff || b(1) !== 0xd8) return 1;
  let at = 2;
  // Segments are FF <marker> <length: 2 bytes, counting itself>. Entropy-coded data starts at SOS (DA), after the headers.
  while (at + 4 <= n && b(at) === 0xff) {
    const marker = b(at + 1);
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return 1;
    const length = (b(at + 2) << 8) | b(at + 3);
    if (length < 2) return 1;
    if (marker === 0xe1) return fromApp1(bytes, at + 4, Math.min(at + 2 + length, n));
    at += 2 + length;
  }
  return 1;
}

/** The Orientation in one APP1 segment (`start` to `end`), or 1. */
function fromApp1(bytes: Uint8Array, start: number, end: number): number {
  // "Exif\0\0", then a TIFF header.
  const b = (p: number) => bytes[p] ?? 0;
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0];
  if (end - start < exif.length + 8 || exif.some((x, i) => b(start + i) !== x)) return 1;
  const tiff = start + exif.length;
  const little = b(tiff) === 0x49 && b(tiff + 1) === 0x49;
  if (!little && !(b(tiff) === 0x4d && b(tiff + 1) === 0x4d)) return 1;
  const u16 = (p: number) => (p + 2 > end ? -1 : little ? b(p) | (b(p + 1) << 8) : (b(p) << 8) | b(p + 1));
  const u32 = (p: number) => (p + 4 > end ? -1 : little ? (u16(p) | (u16(p + 2) << 16)) >>> 0 : ((u16(p) << 16) | u16(p + 2)) >>> 0);
  if (u16(tiff + 2) !== 0x002a) return 1;
  const ifd = u32(tiff + 4);
  if (ifd < 0 || tiff + ifd > end) return 1;
  const entries = u16(tiff + ifd);
  for (let i = 0; i < entries; i++) {
    const entry = tiff + ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (u16(entry) !== 0x0112) continue;
    // Type 3 (SHORT), count 1: the value sits in the first two bytes of the value field.
    const value = u16(entry + 8);
    return u16(entry + 2) === 3 && u32(entry + 4) === 1 && value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/**
 * The picture turned or flipped so that it shows upright, for EXIF Orientation 1 to 8; the same object for 1 or any
 * other value. 5 to 8 swap width and height.
 */
export function orientBitmap(raster: Raster, orientation: number): Raster {
  if (!(orientation >= 2 && orientation <= 8) || !Number.isInteger(orientation)) return raster;
  const { data, width: w, height: h } = raster;
  const swap = orientation >= 5;
  const outW = swap ? h : w;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Where the pixel at (x, y) lands.
      let nx: number;
      let ny: number;
      switch (orientation) {
        case 2: nx = w - 1 - x; ny = y; break;
        case 3: nx = w - 1 - x; ny = h - 1 - y; break;
        case 4: nx = x; ny = h - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = h - 1 - y; ny = x; break;
        case 7: nx = h - 1 - y; ny = w - 1 - x; break;
        default: nx = y; ny = w - 1 - x; // 8
      }
      const from = (y * w + x) * 4;
      const to = (ny * outW + nx) * 4;
      out.set(data.subarray(from, from + 4), to);
    }
  }
  return { data: out, width: outW, height: swap ? w : h };
}
