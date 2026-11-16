// Scans the JPEG and PNG pictures in the LOCAL stack for embedded metadata, with the same scanner the server uses
// (D428). Local only: it refuses any SUPABASE_URL other than http://127.0.0.1:54321. The Storage key is read from
// STORAGE_SECRET_KEY and is never printed. Prints one line per stored picture and exits 1 if any is not ok; rows without a file are counted, not scanned.
//   STORAGE_SECRET_KEY="$(npx supabase status -o env | grep '^SECRET_KEY=' | cut -d= -f2- | tr -d '"')" \
//   SUPABASE_URL=http://127.0.0.1:54321 npx tsx scripts/media-scan.mts [--minutes N]
import postgres from 'postgres';
import { scanImage } from '@omni/booking-domain';
import { supabaseObjectStore } from '../apps/api/src/media/store.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const LOCAL_URL = 'http://127.0.0.1:54321';
const MAX_BYTES = 10_485_760;

const args = process.argv.slice(2);
let minutes = 60;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--minutes' && /^\d+$/.test(args[i + 1] ?? '')) {
    minutes = Number(args[i + 1]);
    i += 1;
  } else {
    process.stdout.write('Usage: npx tsx scripts/media-scan.mts [--minutes N]\n');
    process.exit(2);
  }
}

const url = (process.env['SUPABASE_URL'] ?? '').replace(/\/+$/, '');
if (url !== LOCAL_URL) {
  process.stderr.write(`Refused: SUPABASE_URL must be ${LOCAL_URL} (this tool reads the local stack only).\n`);
  process.exit(2);
}
const secretKey = process.env['STORAGE_SECRET_KEY'] ?? '';
if (secretKey === '') {
  process.stderr.write('Refused: STORAGE_SECRET_KEY is not set.\n');
  process.exit(2);
}

/** The hex markers of a JPEG's segments up to and including the first scan (SOS). */
function jpegMarkers(b: Uint8Array): string[] {
  const out: string[] = [];
  let i = 2; // after SOI
  while (i + 1 < b.length && out.length < 200) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1]!;
    if (m === 0xff) {
      i += 1; // fill byte
      continue;
    }
    out.push(m.toString(16).toUpperCase().padStart(2, '0'));
    if (m === 0xda || m === 0xd9) break;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      i += 2; // no length
      continue;
    }
    if (i + 3 >= b.length) break;
    i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  return out;
}

/** The chunk types of a PNG, in order. */
function pngChunks(b: Uint8Array): string[] {
  const out: string[] = [];
  let i = 8;
  while (i + 8 <= b.length && out.length < 200) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    out.push(String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!));
    i += 12 + len;
  }
  return out;
}

const store = supabaseObjectStore({ url, secretKey, bucket: 'media', timeoutMs: 20_000 });
const sql = postgres(DB, { max: 1, connect_timeout: 5, onnotice: () => {} });
let failed = false;
let missing = 0;
try {
  const rows = await sql<{ id: string; purpose: string; content_type: string; object_path: string }[]>`
    select id::text, purpose, content_type, object_path
      from app.media_objects
     where content_type in ('image/jpeg', 'image/png') and removed_at is null
       and created_at >= now() - make_interval(mins => ${minutes})
     order by created_at`;
  for (const r of rows) {
    const head = `${r.purpose} ${r.id}`;
    const got = await store.read(r.object_path, MAX_BYTES);
    if (got === null) {
      // A row whose file was never uploaded (a test's leftover, an abandoned upload): nothing to scan.
      missing += 1;
      continue;
    }
    if (got === 'tooLarge') {
      process.stdout.write(`${head} >${MAX_BYTES} - too large\n`);
      failed = true;
      continue;
    }
    const type = r.content_type === 'image/png' ? 'image/png' : 'image/jpeg';
    const scan = scanImage(got.bytes, type);
    const markers = type === 'image/png' ? pngChunks(got.bytes) : jpegMarkers(got.bytes);
    const label = scan.ok ? 'ok' : scan.reason === 'metadata' ? `metadata:${String(scan.found)}` : 'malformed';
    const size = scan.ok ? `${scan.width}x${scan.height}` : '-';
    process.stdout.write(`${head} ${got.bytes.length} ${size} ${label} [${markers.join(' ')}]\n`);
    if (!scan.ok) failed = true;
  }
  process.stdout.write(
    `${rows.length - missing} picture(s) scanned from the last ${minutes} minute(s); ${missing} row(s) without a file skipped.\n`,
  );
} finally {
  await sql.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
