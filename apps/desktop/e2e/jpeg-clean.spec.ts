import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { scanImage } from '@omni/booking-domain/profile';

// D428, D429: what the app's two encode paths (toJpeg in src/main/index.ts) write, at 2000 px, 800 px and the 480 px
// small, must pass the server's metadata scan.
// toJpeg is not exported (index.ts starts the app when imported), so the evaluate below repeats its two encode
// paths with the same calls and qualities: resize then toJPEG(80), and (turned pictures) toBitmap, createFromBitmap, toJPEG(80).

let app: ElectronApplication;
let userData: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'omni-desktop-e2e-'));
  app = await electron.launch({ args: ['out/main/index.js', `--user-data-dir=${userData}`] });
});

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

type Made = { name: string; bytes: number[]; decodes: boolean };

test('JPEGs written by both encode paths carry no metadata, from a source that does', async () => {
  const result = await app.evaluate(({ nativeImage }) => {
    const segment = (marker: number, payload: Buffer): Buffer => {
      const head = Buffer.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]);
      return Buffer.concat([head, payload]);
    };
    // A 3000x2000 BGRA gradient, written with toJPEG(90).
    const w = 3000;
    const h = 2000;
    const raw = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        raw[i] = x % 256;
        raw[i + 1] = y % 256;
        raw[i + 2] = (x + y) % 256;
        raw[i + 3] = 255;
      }
    }
    const plain = nativeImage.createFromBitmap(raw, { width: w, height: h }).toJPEG(90);
    // Little-endian TIFF with IFD0 (orientation, GPS pointer) and a GPS IFD.
    const tiff = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // header, IFD0 at 8
      0x02, 0x00, // two entries
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, // orientation 6
      0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x26, 0x00, 0x00, 0x00, // GPS IFD at 38
      0x00, 0x00, 0x00, 0x00, // next IFD
      0x01, 0x00, // GPS IFD: one entry
      0x01, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x4e, 0x00, 0x00, 0x00, // latitude ref "N"
      0x00, 0x00, 0x00, 0x00,
    ]);
    const exif = segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]));
    const xmp = segment(
      0xe1,
      Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><note>synthetic</note></x:xmpmeta>', 'latin1'),
    );
    const com = segment(0xfe, Buffer.from('synthetic comment', 'latin1'));
    const input = Buffer.concat([plain.subarray(0, 2), exif, xmp, com, plain.subarray(2)]);

    const outputs: Made[] = [];
    const record = (name: string, out: Buffer) =>
      outputs.push({ name, bytes: Array.from(out), decodes: !nativeImage.createFromBuffer(out).isEmpty() });
    const decoded = nativeImage.createFromBuffer(input);
    const size = decoded.getSize();
    for (const maxEdge of [2000, 800, 480]) {
      const fitted = decoded.resize(size.width >= size.height ? { width: maxEdge, quality: 'best' } : { height: maxEdge, quality: 'best' });
      record(`resize ${maxEdge}`, fitted.toJPEG(80));
      const s = fitted.getSize();
      const bitmapped = nativeImage.createFromBitmap(Buffer.from(fitted.toBitmap()), { width: s.width, height: s.height });
      record(`bitmap ${maxEdge}`, bitmapped.toJPEG(80));
    }
    return { input: Array.from(input), outputs };
  });

  const markers = (bytes: Uint8Array): string => {
    const found: string[] = [];
    let at = 2;
    while (at + 3 < bytes.length && bytes[at] === 0xff) {
      const m = bytes[at + 1] as number;
      found.push(m.toString(16));
      if (m === 0xda) break;
      at += 2 + (((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number));
    }
    return found.join(' ');
  };

  const input = Uint8Array.from(result.input);
  expect(scanImage(input, 'image/jpeg').ok, `the source must carry metadata: [${markers(input)}]`).toBe(false);
  expect(result.outputs).toHaveLength(6);
  for (const out of result.outputs) {
    const bytes = Uint8Array.from(out.bytes);
    const scan = scanImage(bytes, 'image/jpeg');
    console.log(`MARKERS ${out.name}: [${markers(bytes)}] ${JSON.stringify(scan)}`);
    expect(scan.ok, `${out.name}: [${markers(bytes)}] ${JSON.stringify(scan)}`).toBe(true);
    expect(out.decodes, `${out.name} decodes`).toBe(true);
  }
});
