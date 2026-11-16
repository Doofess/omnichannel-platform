// Synthetic JPEG and PNG builders for the metadata scanner tests (D428) and, later, the API tests.
// The files are structurally valid (markers, lengths, chunk CRCs) but are not decodable pictures.
import { crc32 } from 'node:zlib';

export type JpegSegment = {
  marker: number;
  payload: Uint8Array;
  /** Extra FF fill bytes written before the marker (allowed by the JPEG standard). */
  fill?: number;
};
export type PngChunk = { type: string; data: Uint8Array };

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

/** FF marker, two-byte length (payload plus the length field itself), payload. */
export function jpegSegment(marker: number, payload: Uint8Array, fill = 0): Uint8Array {
  const length = payload.length + 2;
  if (length > 0xffff) throw new Error('JPEG segment payload is too long');
  const out = new Uint8Array(fill + 4 + payload.length);
  out.fill(0xff, 0, fill);
  out[fill] = 0xff;
  out[fill + 1] = marker;
  out[fill + 2] = length >> 8;
  out[fill + 3] = length & 0xff;
  out.set(payload, fill + 4);
  return out;
}

const u16 = (value: number): number[] => [(value >> 8) & 0xff, value & 0xff];
const u32 = (value: number): number[] => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

export function jpegBytes(
  o: {
    width?: number;
    height?: number;
    /** Extra segments, written after APP0 and before the tables. */
    segments?: readonly JpegSegment[];
    /** Entropy-coded bytes of the first scan. Default: two plain bytes. Must be valid entropy data. */
    entropy?: Uint8Array;
    /** Segments written between the first scan and a second SOS, which makes the file progressive-shaped. */
    betweenScans?: readonly JpegSegment[];
    /** Bytes written after EOI. */
    trailing?: Uint8Array;
    /** Exact total length of the file, trailing bytes included. Pads the last scan's entropy data. */
    size?: number;
  } = {},
): Uint8Array {
  const width = o.width ?? 64;
  const height = o.height ?? 48;
  const app0 = jpegSegment(
    0xe0,
    Uint8Array.from([...ascii('JFIF\0'), 1, 1, 0, ...u16(1), ...u16(1), 0, 0]),
  );
  const dqt = jpegSegment(0xdb, Uint8Array.from([0, ...new Array<number>(64).fill(16)]));
  const sof0 = jpegSegment(0xc0, Uint8Array.from([8, ...u16(height), ...u16(width), 1, 1, 0x11, 0]));
  const dht = jpegSegment(0xc4, Uint8Array.from([0, 1, ...new Array<number>(15).fill(0), 0]));
  const sos = jpegSegment(0xda, Uint8Array.from([1, 1, 0, 0, 63, 0]));
  const entropy = o.entropy ?? Uint8Array.from([0x12, 0x34]);
  const between = o.betweenScans ?? [];
  const second = between.length > 0;

  const head: Uint8Array[] = [Uint8Array.from([0xff, 0xd8]), app0];
  for (const s of o.segments ?? []) head.push(jpegSegment(s.marker, s.payload, s.fill ?? 0));
  head.push(dqt, sof0, dht, sos);
  const tail: Uint8Array[] = [];
  if (second) {
    for (const s of between) tail.push(jpegSegment(s.marker, s.payload, s.fill ?? 0));
    tail.push(sos);
  }
  const closing = Uint8Array.from([0xff, 0xd9]);
  const trailing = o.trailing ?? new Uint8Array(0);

  let fixed = closing.length + trailing.length;
  for (const part of head) fixed += part.length;
  for (const part of tail) fixed += part.length;
  const lastEntropy = second ? new Uint8Array(0) : entropy;
  fixed += second ? entropy.length : 0;
  let padding = 0;
  if (o.size !== undefined) {
    padding = o.size - fixed - lastEntropy.length;
    if (padding < 0) throw new Error(`size ${o.size} is smaller than the ${fixed + lastEntropy.length} bytes needed`);
  }
  const pad = new Uint8Array(padding).fill(0x55);
  // Padding is plain entropy bytes (never FF) appended to the last scan.
  const parts: Uint8Array[] = [...head];
  if (second) parts.push(entropy, ...tail, pad);
  else parts.push(entropy, pad);
  parts.push(closing, trailing);
  return concatBytes(parts);
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = ascii(type);
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const checked = out.subarray(4, 8 + data.length);
  out.set(u32(crc32(checked)), 8 + data.length);
  return out;
}

export function pngBytes(
  o: {
    width?: number;
    height?: number;
    /** Chunks written between IHDR and IDAT (for PLTE and the like). */
    earlyChunks?: readonly PngChunk[];
    /** Chunks written after IDAT and before IEND. */
    chunks?: readonly PngChunk[];
    /** Bytes written after IEND. */
    trailing?: Uint8Array;
    /** Exact total length of the file, trailing bytes included. Pads the IDAT data. */
    size?: number;
  } = {},
): Uint8Array {
  const width = o.width ?? 64;
  const height = o.height ?? 48;
  const ihdr = pngChunk('IHDR', Uint8Array.from([...u32(width), ...u32(height), 8, 2, 0, 0, 0]));
  const iend = pngChunk('IEND', new Uint8Array(0));
  const early = (o.earlyChunks ?? []).map((c) => pngChunk(c.type, c.data));
  const late = (o.chunks ?? []).map((c) => pngChunk(c.type, c.data));
  const trailing = o.trailing ?? new Uint8Array(0);

  let fixed = PNG_SIGNATURE.length + ihdr.length + 12 + iend.length + trailing.length;
  for (const part of early) fixed += part.length;
  for (const part of late) fixed += part.length;
  const baseData = 2;
  let dataLength = baseData;
  if (o.size !== undefined) {
    dataLength = o.size - fixed;
    if (dataLength < 0) throw new Error(`size ${o.size} is smaller than the ${fixed} bytes needed`);
  }
  const idat = pngChunk('IDAT', new Uint8Array(dataLength).fill(0x55));
  return concatBytes([Uint8Array.from(PNG_SIGNATURE), ihdr, ...early, idat, ...late, iend, trailing]);
}
