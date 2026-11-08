import { describe, expect, it, vi } from 'vitest';
import { randomPhone } from './support/fixtures.js';

const blockOf = (phone: string): string => phone.slice('+972500'.length, '+972500'.length + 5);

describe('test phones', () => {
  it('randomPhone_draws_from_a_block_of_its_own', async () => {
    const a = randomPhone();
    const b = randomPhone();
    expect(a).toMatch(/^\+972500\d{9}$/);
    expect(b).toMatch(/^\+972500\d{9}$/);
    expect(a).not.toBe(b);
    expect(blockOf(a)).toBe(blockOf(b));

    vi.resetModules();
    const fresh = await import('./support/fixtures.js');
    const c = fresh.randomPhone();
    expect(c).toMatch(/^\+972500\d{9}$/);
    expect(blockOf(c)).not.toBe(blockOf(a));
  });
});
