// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readThemePreference, saveThemePreference } from '../../../src/renderer/account/themePreference';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('theme preference (D144, D458)', () => {
  it('a fresh install follows the device', () => {
    expect(readThemePreference()).toBe('system');
  });

  it('a saved choice is read back, and an unknown value follows the device', () => {
    saveThemePreference('dark');
    expect(readThemePreference()).toBe('dark');
    window.localStorage.setItem('omni.desktop.theme', 'sepia');
    expect(readThemePreference()).toBe('system');
  });

  it('storage that throws follows the device', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readThemePreference()).toBe('system');
  });
});
