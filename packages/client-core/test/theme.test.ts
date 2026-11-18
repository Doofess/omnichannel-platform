import { describe, expect, it } from 'vitest';
import { brandTokens, tokens, type ThemeName } from '../src/theme.js';
import { legalLinks } from '../src/legal.js';

describe('brand tokens', () => {
  it('golds is the existing token object', () => {
    expect(brandTokens.golds.light).toBe(tokens.light);
    expect(brandTokens.golds.dark).toBe(tokens.dark);
  });

  it('gymbro differs only in the accent pair', () => {
    const accents = { light: ['#111111', '#FFFFFF'], dark: ['#F5F5F5', '#111111'] } as const;
    for (const m of ['light', 'dark'] as ThemeName[]) {
      const { accent, onAccent, ...rest } = brandTokens.gymbro[m];
      const { accent: _a, onAccent: _o, ...base } = tokens[m];
      expect(rest).toEqual(base);
      expect([accent, onAccent]).toEqual(accents[m]);
    }
  });
});

describe('legal links', () => {
  it('are the two website pages', () => {
    expect(legalLinks).toEqual({ terms: 'https://bookandry.com/terms', privacy: 'https://bookandry.com/privacy' });
  });
});
