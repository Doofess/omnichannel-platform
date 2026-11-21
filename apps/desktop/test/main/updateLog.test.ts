import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

  it('rolls the file to updater.log.old once it reaches its cap', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, { maxBytes: 200 });
    let written = 0;
    for (let i = 0; i < 20; i++) {
      const message = `line ${i} ${'x'.repeat(30)}`;
      log.info(message);
      written += `${new Date().toISOString()} INFO ${message}\n`.length;
    }
    // No exact bound on the size: a scanner holding the .old file for a moment delays a roll, and the file then goes over
    // its cap until a later write (issue #170). The exact roll is checked in the next test.
    expect(statSync(file).size).toBeLessThan(written);
    expect(existsSync(`${file}.old`)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('line 19');
  });

  it('still writes every line when the roll fails, and tries the roll again at the next write', () => {
    const file = join(dir, 'updater.log');
    // A directory at the .old path makes every rename onto it fail, as a file held open by a scanner does on Windows.
    mkdirSync(`${file}.old`);
    writeFileSync(join(`${file}.old`, 'held'), '');
    const log = createFileLogger(file, { maxBytes: 200 });
    for (let i = 0; i < 20; i++) log.info(`line ${i} ${'x'.repeat(30)}`);
    const text = readFileSync(file, 'utf8');
    for (let i = 0; i < 20; i++) expect(text).toContain(`line ${i} `);
    expect(statSync(`${file}.old`).isDirectory()).toBe(true);

    // Once the .old path is free again, the next write rolls the oversized file and starts a new one.
    rmSync(`${file}.old`, { recursive: true, force: true });
    log.info('after the hold');
    expect(readFileSync(`${file}.old`, 'utf8')).toContain('line 19 ');
    expect(readFileSync(file, 'utf8')).toMatch(/^\S+ INFO after the hold\n$/);
  });

  it('never throws when the file cannot be written', () => {
    const log = createFileLogger(join(dir, 'missing', 'deeper', 'updater.log'), { ensureDir: false });
    expect(() => log.info('x')).not.toThrow();
  });
});
