import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

/** The shape electron-updater accepts as `autoUpdater.logger`. */
export interface UpdaterLogger {
  info(message?: unknown): void;
  warn(message?: unknown): void;
  error(message?: unknown): void;
  debug?(message: string): void;
}

const text = (parts: unknown[]): string =>
  parts.map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === 'string' ? p : JSON.stringify(p) ?? String(p))).join(' ');

const errorCode = (e: unknown): string =>
  e instanceof Error && typeof (e as NodeJS.ErrnoException).code === 'string' ? String((e as NodeJS.ErrnoException).code) : 'unknown';

/** The last whole lines of the file that fit in `bytes`; nothing when it cannot be read. */
const newestLines = (file: string, bytes: number): Buffer => {
  try {
    const all = readFileSync(file);
    if (all.length <= bytes) return all;
    const cut = all.indexOf(0x0a, all.length - bytes - 1);
    return cut === -1 ? Buffer.alloc(0) : all.subarray(cut + 1);
  } catch {
    return Buffer.alloc(0);
  }
};

/**
 * A small appending logger for update problems on a gym PC. When the file reaches `maxBytes` it rolls to `<file>.old`
 * (replacing the previous one). It never throws: logging must not break an update.
 *
 * A roll that fails, as when another process holds `<file>.old` open for a moment on Windows, does not lose the line
 * (issue #170): the first failure in a row is noted in the file with its error code, the line is appended anyway, and
 * every later write tries the roll again. If the roll still fails once the file reaches twice the cap, the file is cut
 * to its newest lines (up to the cap) under a line saying so. So the file stays under twice the cap plus a line or two;
 * a roll that succeeds late can move such a file to `<file>.old`, so the two files together stay under about four times
 * the cap.
 */
export function createFileLogger(
  file: string,
  opts: { maxBytes?: number; now?: () => Date; ensureDir?: boolean; rename?: (from: string, to: string) => void } = {},
): UpdaterLogger {
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  const now = opts.now ?? (() => new Date());
  const rename = opts.rename ?? renameSync;
  const old = `${file}.old`;
  if (opts.ensureDir !== false) {
    try {
      mkdirSync(dirname(file), { recursive: true });
    } catch {
      // Writing will fail quietly below.
    }
  }
  const line = (level: string, parts: unknown[]): string => `${now().toISOString()} ${level} ${text(parts)}\n`;
  let rollFailing = false;
  const write = (level: string, parts: unknown[]): void => {
    try {
      let size = 0;
      try {
        size = statSync(file).size;
      } catch {
        // No file yet.
      }
      if (size >= maxBytes) {
        try {
          rename(file, old);
          rollFailing = false;
        } catch (e) {
          const code = errorCode(e);
          try {
            if (size >= 2 * maxBytes) {
              const note = line('WARN', [
                `rolling to ${basename(old)} failed (${code}) up to twice the cap, so this file was cut to its newest lines`,
              ]);
              writeFileSync(file, Buffer.concat([Buffer.from(note), newestLines(file, maxBytes)]));
            } else if (!rollFailing) {
              appendFileSync(file, line('WARN', [`rolling to ${basename(old)} failed (${code}); writing on past the cap and trying again at each line`]));
            }
          } catch {
            // The note and the cut are best effort: the line itself is still written below.
          }
          // Stays set until a roll succeeds; after a cut, the line at the top of the file names the failure.
          rollFailing = true;
        }
      }
      appendFileSync(file, line(level, parts));
    } catch {
      // Diagnostics only.
    }
  };
  return {
    info: (...m: unknown[]) => write('INFO', m),
    warn: (...m: unknown[]) => write('WARN', m),
    error: (...m: unknown[]) => write('ERROR', m),
    debug: (...m: unknown[]) => write('DEBUG', m),
  };
}
