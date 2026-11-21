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
    let rolled = 0;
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
        rolled++;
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
    // The first roll has no old file to collide with; without a held one, every roll succeeds.
    expect(rolled).toBeGreaterThanOrEqual(failed === 0 ? 5 : 1);
    expect(existsSync(`${file}.old`)).toBe(true);
    expect(readFileSync(`${file}.old`, 'utf8')).toContain('INFO line ');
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

  it('cuts the file to its newest lines at twice the cap while the roll keeps failing', () => {
    const file = join(dir, 'updater.log');
    const log = createFileLogger(file, { maxBytes: 1000, rename: held('EPERM') });
    let cuts = 0;
    let before = 0;
    for (let i = 0; i < 100; i++) {
      log.info(`line ${i} ${'x'.repeat(30)}`);
      const size = statSync(file).size;
      if (size < before) {
        cuts++;
        // A cut keeps the newest whole lines up to the cap, under the note: the line just written and the ones before it.
        const text = readFileSync(file, 'utf8');
        expect(text).toMatch(/^\S+ WARN rolling to updater\.log\.old failed \(EPERM\) up to twice the cap, so this file was cut to its newest lines\n\S+ INFO line \d+ x+\n/);
        for (let j = i - 12; j <= i; j++) expect(text).toContain(`INFO line ${j} `);
        expect(size).toBeGreaterThan(1000);
      }
      before = size;
      // Twice the cap, plus the note and one line.
      expect(size).toBeLessThan(2 * 1000 + 250);
    }
    expect(cuts).toBeGreaterThanOrEqual(2);
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain('INFO line 0 ');
    // Every line is whole: each one after the note starts with a time stamp.
    for (const l of text.trimEnd().split('\n')) expect(l).toMatch(/^\d{4}-\d\d-\d\dT\S+Z (INFO|WARN) /);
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
