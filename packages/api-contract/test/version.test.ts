import { describe, expect, it } from 'vitest';
import { compareVersions } from '../src/version.js';

describe('compareVersions', () => {
  it('compares_versions_numerically', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.3-beta', '1.2.3')).toBe(0);
    expect(() => compareVersions('0.1', '0.1.0')).toThrow(RangeError);
    expect(() => compareVersions('0.1.0', 'abc')).toThrow(RangeError);
  });
});
