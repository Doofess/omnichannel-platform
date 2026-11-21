import { mkdtempSync, readFileSync, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileLogger } from '../../src/main/updateLog';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'updlog-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A rename that fails as Windows does while another process holds the target open. */
const held = (code: string) => (): never => {
  throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
};

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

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
    const renames: string[] = [];
    let failed = 0;
    const log = createFileLogger(file, {
      maxBytes: 200,
      rename: (from, to) => {
        renames.push(to);
        try {
          renameSync(from, to);
        } catch (e) {
          failed++; // a scanner holding the old file for a moment (issue #170)
          throw e;
        }
      },
    });
    for (let i = 0; i < 20; i++) {
      log.info(`line ${i} ${'x'.repeat(30)}`);
      // One line is about 70 bytes: while every roll succeeds the file stays under the cap plus one line; after a held
      // roll, under the hard bound of the next test.
      expect(statSync(file).size).toBeLessThan(failed === 0 ? 200 + 80 : 2 * 200 + 250);
    }
    expect(renames.length).toBeGreaterThanOrEqual(5);
    expect(new Set(renames)).toEqual(new Set([`${file}.old`]));
    expect(readFileSync(file, 'utf8')).toContain('line 19');
  });

  it('still writes every line when the roll fails, says so once, and rolls at a later write', () => {
    const file = join(dir, 'updater.log');
    let hold = true;
    const log = createFileLogger(file, {
      maxBytes: 1000,
      rename: (from, to) => (hold ? held('EBUSY')() : renameSync(from, to)),
    });
    for (let i = 0; i < 20; i++) log.info(`line ${i} ${'x'.repeat(30)}`);
    const text = readFileSync(file, 'utf8');
    for (let i = 0; i < 20; i++) expect(text).toContain(`line ${i} `);
    expect(statSync(file).size).toBeGreaterThan(1000);
    expect(count(text, 'rolling to updater.log.old failed (EBUSY); writing on past the cap')).toBe(1);
    expect(existsSync(`${file}.old`)).toBe(false);

    // Once the old file is free again, the next write rolls the oversized file and starts a new one.
    hold = false;
    log.info('after the hold');
    expect(readFileSync(`${file}.old`, 'utf8')).toContain('line 19 ');
    expect(readFileSync(file, 'utf8')).toMatch(/^\S+ INFO after the hold\n$/);
  });

  it('starts the file again at twice the cap while the roll keeps failing, keeping the newest lines', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, { maxBytes: 200, rename: held('EPERM') });
    for (let i = 0; i < 60; i++) {
      log.info(`line ${i} ${'x'.repeat(30)}`);
      // Twice the cap, plus the line that says the file started again and one line.
      expect(statSync(file).size).toBeLessThan(2 * 200 + 250);
    }
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('line 59 ');
    expect(text).toContain('rolling to updater.log.old failed (EPERM) up to twice the cap, so this file started again');
    expect(text).not.toContain('line 0 ');
    expect(existsSync(`${file}.old`)).toBe(false);
  });

  it('never throws when the file cannot be written', () => {
    const log = createFileLogger(join(dir, 'missing', 'deeper', 'updater.log'), { ensureDir: false });
    expect(() => log.info('x')).not.toThrow();
  });

  it('never throws when the roll fails with something that is not an Error', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, {
      maxBytes: 10,
      rename: () => {
        throw 'odd';
      },
    });
    expect(() => {
      log.info('one');
      log.info('two');
    }).not.toThrow();
    expect(readFileSync(file, 'utf8')).toContain('failed (unknown)');
    expect(readFileSync(file, 'utf8')).toContain('INFO two');
  });
});
