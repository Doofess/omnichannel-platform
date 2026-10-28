import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rolesAt } from '@omni/client-core/roles';
import type { Me } from '@omni/api-contract';
import type { BridgeResult } from '../shared/bridge';
import { problemResult } from './api-bridge';

export const IDLE_DEFAULT_MIN = 15;
export const IDLE_MIN = 5;
export const IDLE_MAX = 120;
export const IDLE_STEP = 5;

const FILE = 'settings.json';

export const isValidIdleMinutes = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= IDLE_MIN && n <= IDLE_MAX && n % IDLE_STEP === 0;

export interface Settings {
  idleMinutes(): number;
  /** `minutes` comes from the renderer: only a manager of some branch may change it, and only on the 5-minute grid. */
  setIdleMinutes(minutes: unknown): Promise<BridgeResult<number>>;
}

/** Per-PC settings in `<dir>/settings.json`. `getMe` reads the signed-in account from the API. */
export function createSettings(
  dir: string,
  getMe: () => Promise<BridgeResult<Me>>,
  onChange: (idleMinutes: number) => void = () => {},
): Settings {
  const path = join(dir, FILE);

  function idleMinutes(): number {
    try {
      const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).idleMinutes : undefined;
      return isValidIdleMinutes(value) ? value : IDLE_DEFAULT_MIN;
    } catch {
      return IDLE_DEFAULT_MIN;
    }
  }

  return {
    idleMinutes,
    async setIdleMinutes(minutes) {
      if (!isValidIdleMinutes(minutes)) return problemResult(400, 'INVALID_REQUEST');
      const me = await getMe();
      if (!me.ok) return me;
      const isManager = me.data.branches.some((b) => rolesAt(me.data, b.branch_id).includes('manager'));
      if (!isManager) return problemResult(403, 'FORBIDDEN');
      mkdirSync(dir, { recursive: true });
      const temp = `${path}.tmp`;
      writeFileSync(temp, JSON.stringify({ idleMinutes: minutes }));
      renameSync(temp, path);
      onChange(minutes);
      return { ok: true, data: minutes };
    },
  };
}
