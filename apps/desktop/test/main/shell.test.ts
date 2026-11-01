import { describe, expect, it } from 'vitest';
import { BRIDGE_KEYS, CHANNELS } from '../../src/shared/bridge';

describe('bridge contract', () => {
  it('channel names follow desktop:<area>:<op>', () => {
    for (const name of Object.values(CHANNELS)) expect(name).toMatch(/^desktop:[a-z]+:[A-Za-z]+$/);
    expect(Object.isFrozen(CHANNELS)).toBe(true);
  });
  it('bridge keys are unique', () => {
    expect(new Set(BRIDGE_KEYS).size).toBe(BRIDGE_KEYS.length);
  });
});
