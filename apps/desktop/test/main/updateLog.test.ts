import { mkdtempSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileLogger } from '../../src/main/updateLog';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'updlog-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('updater file logger', () => {
  it('appends info, warn, error and debug lines with their level', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, { now: () => new Date('2026-11-06T10:00:00Z') });
    log.info('checking 1');
    log.warn('slow');
    log.error(new Error('boom'));
    log.debug?.('detail');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('2026-11-06T10:00:00.000Z INFO checking 1');
    expect(text).toContain('WARN slow');
    expect(text).toContain('ERROR Error: boom');
    expect(text).toContain('DEBUG detail');
  });

  it('keeps the file under its cap by rolling it to updater.log.old', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, { maxBytes: 200 });
    for (let i = 0; i < 20; i++) log.info(`line ${i} ${'x'.repeat(30)}`);
    expect(statSync(file).size).toBeLessThanOrEqual(400);
    expect(existsSync(`${file}.old`)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('line 19');
  });

  it('never throws when the file cannot be written', () => {
    const log = createFileLogger(join(dir, 'missing', 'deeper', 'updater.log'), { ensureDir: false });
    expect(() => log.info('x')).not.toThrow();
  });
});
