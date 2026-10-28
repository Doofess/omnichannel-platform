import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Me } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSettings } from '../../src/main/settings';
import type { BridgeResult } from '../../src/shared/bridge';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'omni-settings-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const meWith = (staffRoles: string[]): Me =>
  ({
    account_id: 'a',
    branches: [{ branch_id: 'b1', staff_roles: staffRoles }],
  }) as unknown as Me;
const asMe = (me: Me): (() => Promise<BridgeResult<Me>>) => async () => ({ ok: true, data: me });

describe('idle setting', () => {
  it('default is 15', () => {
    expect(createSettings(dir, asMe(meWith([]))).idleMinutes()).toBe(15);
  });

  it('rejects 7 and 125 (and other values off the 5-minute grid)', async () => {
    const s = createSettings(dir, asMe(meWith(['manager'])));
    for (const bad of [7, 125, 0, 4, -5, 17.5, Number.NaN, Number.POSITIVE_INFINITY, 1e9]) {
      const r = await s.setIdleMinutes(bad);
      expect(r).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(s.idleMinutes()).toBe(15);
  });

  it('rejects a value that is not a number', async () => {
    const s = createSettings(dir, asMe(meWith(['manager'])));
    expect(await s.setIdleMinutes('30' as unknown as number)).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
  });

  it('non-manager cannot change it', async () => {
    const s = createSettings(dir, asMe(meWith(['trainer', 'receptionist'])));
    expect(await s.setIdleMinutes(30)).toEqual({
      ok: false,
      problem: { status: 403, code: 'FORBIDDEN', fieldErrors: [] },
    });
    expect(s.idleMinutes()).toBe(15);
  });

  it('a failed me lookup is reported as it is and changes nothing', async () => {
    const s = createSettings(dir, async () => ({ ok: false, network: true }));
    expect(await s.setIdleMinutes(30)).toEqual({ ok: false, network: true });
    expect(s.idleMinutes()).toBe(15);
  });

  it('manager sets 30 and it persists', async () => {
    const onChange = vi.fn();
    const s = createSettings(dir, asMe(meWith(['manager'])), onChange);
    expect(await s.setIdleMinutes(30)).toEqual({ ok: true, data: 30 });
    expect(onChange).toHaveBeenCalledWith(30);
    expect(s.idleMinutes()).toBe(30);
    expect(createSettings(dir, asMe(meWith([]))).idleMinutes()).toBe(30);
  });

  it('a damaged or out-of-range file falls back to 15', () => {
    writeFileSync(join(dir, 'settings.json'), '{"idleMinutes": 7}');
    expect(createSettings(dir, asMe(meWith([]))).idleMinutes()).toBe(15);
    writeFileSync(join(dir, 'settings.json'), 'not json');
    expect(createSettings(dir, asMe(meWith([]))).idleMinutes()).toBe(15);
  });
});
