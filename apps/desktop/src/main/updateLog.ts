import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** The shape electron-updater accepts as `autoUpdater.logger`. */
export interface UpdaterLogger {
  info(message?: unknown): void;
  warn(message?: unknown): void;
  error(message?: unknown): void;
  debug?(message: string): void;
}

const text = (parts: unknown[]): string =>
  parts.map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === 'string' ? p : JSON.stringify(p) ?? String(p))).join(' ');

/**
 * A small appending logger for update problems on a gym PC. When the file reaches `maxBytes` it rolls to `<file>.old`
 * (replacing the previous one), so the two files together stay near twice the cap. It never throws: logging must not
 * break an update. A roll that fails, as when another process holds `<file>.old` open for a moment on Windows, does not
 * lose the line (issue #170): the line is appended anyway, the file goes over its cap for a while, and the next write
 * tries the roll again.
 */
export function createFileLogger(
  file: string,
  opts: { maxBytes?: number; now?: () => Date; ensureDir?: boolean } = {},
): UpdaterLogger {
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  const now = opts.now ?? (() => new Date());
  if (opts.ensureDir !== false) {
    try {
      mkdirSync(dirname(file), { recursive: true });
    } catch {
      // Writing will fail quietly below.
    }
  }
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
          renameSync(file, `${file}.old`);
        } catch {
          // Held for a moment (EPERM or EBUSY): keep writing to the current file and roll at a later write.
        }
      }
      appendFileSync(file, `${now().toISOString()} ${level} ${text(parts)}\n`);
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
