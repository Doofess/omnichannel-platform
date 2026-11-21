import { appendFileSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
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

/**
 * A small appending logger for update problems on a gym PC. When the file reaches `maxBytes` it rolls to `<file>.old`
 * (replacing the previous one). It never throws: logging must not break an update.
 *
 * A roll that fails, as when another process holds `<file>.old` open for a moment on Windows, does not lose the line
 * (issue #170): the first failure in a row is noted in the file with its error code, the line is appended anyway, and
 * every later write tries the roll again. If the roll still fails once the file reaches twice the cap, the file starts
 * again with a line saying so, keeping the newest lines. So the file stays under twice the cap (plus a line or two), and
 * the two files together under three times it.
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
          if (size >= 2 * maxBytes) {
            writeFileSync(
              file,
              line('WARN', [`rolling to ${basename(old)} failed (${code}) up to twice the cap, so this file started again; its earlier lines are gone`]),
            );
          } else if (!rollFailing) {
            appendFileSync(file, line('WARN', [`rolling to ${basename(old)} failed (${code}); writing on past the cap and trying again at each line`]));
          }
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
