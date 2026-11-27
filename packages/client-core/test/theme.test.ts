import { describe, expect, it } from 'vitest';
import { brandTokens, tokens, type ThemeName } from '../src/theme.js';
import { legalLinks } from '../src/legal.js';

describe('brand tokens', () => {
  it('golds is the existing token object', () => {
    expect(brandTokens.golds.light).toBe(tokens.light);
    expect(brandTokens.golds.dark).toBe(tokens.dark);
  });

  it('gymbro differs only in the accent pair and the soft pair', () => {
    const accents = { light: ['#111111', '#FFFFFF', '#E4E4E1', '#111111'], dark: ['#F5F5F5', '#111111', '#454545', '#F5F5F5'] } as const;
    for (const m of ['light', 'dark'] as ThemeName[]) {
      const { accent, onAccent, accentSoft, onAccentSoft, ...rest } = brandTokens.gymbro[m];
      const { accent: _a, onAccent: _o, accentSoft: _s, onAccentSoft: _os, ...base } = tokens[m];
      expect(rest).toEqual(base);
      expect([accent, onAccent, accentSoft, onAccentSoft]).toEqual(accents[m]);
    }
  });

  it('the soft tone of the buttons (D533): a pale yellow under black text, and a deep tint under pale yellow in dark mode', () => {
    expect([tokens.light.accentSoft, tokens.light.onAccentSoft]).toEqual(['#FFE48A', '#111111']);
    expect([tokens.dark.accentSoft, tokens.dark.onAccentSoft]).toEqual(['#4A3D00', '#FFE48A']);
  });
});

describe('legal links', () => {
  it('are the two website pages', () => {
    expect(legalLinks).toEqual({ terms: 'https://bookandry.com/terms', privacy: 'https://bookandry.com/privacy' });
  });
});
