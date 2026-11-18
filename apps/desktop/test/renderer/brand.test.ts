// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND_KEY, brandOf, rememberBrand, rememberedBrand } from '../../src/renderer/app/brand';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('desktop brand', () => {
  it('no key gives gymbro', () => {
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('the golds value gives golds and any other value gives gymbro', () => {
    window.localStorage.setItem(BRAND_KEY, 'golds');
    expect(rememberedBrand()).toBe('golds');
    window.localStorage.setItem(BRAND_KEY, 'x');
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('storage that throws gives gymbro', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('signed in is golds whatever is stored', () => {
    expect(brandOf(true)).toBe('golds');
    window.localStorage.setItem(BRAND_KEY, 'x');
    expect(brandOf(true)).toBe('golds');
    expect(brandOf(false)).toBe('gymbro');
  });

  it('remembering writes golds, and a write that throws is swallowed', () => {
    rememberBrand();
    expect(rememberedBrand()).toBe('golds');
    window.localStorage.clear();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => rememberBrand()).not.toThrow();
  });
});
