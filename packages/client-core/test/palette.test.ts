import { describe, expect, it } from 'vitest';
import { COLOUR_KEYS, type ColourKey } from '@omni/booking-domain';
import { tokens, type ThemeName } from '../src/theme.js';
import { composite, contrast, deltaE2000, deltaE2000Lab, type Vision } from './colourMath.js';

// The eleven appointment colours (D469) recomputed from the tokens, by the method of
// docs/research/APPOINTMENT_COLOURS.md §4.3. A changed swatch that breaks a floor fails here.

const MODES: ThemeName[] = ['light', 'dark'];
// Every ground a colour bar sits on: the page and surface of each mode, and the dark raised ground (D424).
const GROUNDS: Record<ThemeName, string[]> = {
  light: ['#FFFFFF', '#F5F5F3'],
  dark: ['#1F1F1F', '#2A2A2A', '#303030'],
};
const FLOORS: Record<Vision, number> = { normal: 10, protan: 6, deutan: 7, tritan: 4 };

const pairs = (): [ColourKey, ColourKey][] =>
  COLOUR_KEYS.flatMap((a, i) => COLOUR_KEYS.slice(i + 1).map((b): [ColourKey, ColourKey] => [a, b]));

describe('colour maths', () => {
  it('CIEDE2000 matches Sharma pair 1', () => {
    expect(Math.abs(deltaE2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485]) - 2.0425)).toBeLessThan(1e-4);
  });

  it('#767676 on white is 4.54', () => {
    expect(contrast('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });
});

describe('appointment palette', () => {
  it('both modes hold exactly COLOUR_KEYS', () => {
    for (const mode of MODES) expect(Object.keys(tokens[mode].palette), mode).toEqual([...COLOUR_KEYS]);
  });

  it('bar is at least 3:1 on every page ground', () => {
    for (const mode of MODES) {
      for (const key of COLOUR_KEYS) {
        for (const ground of GROUNDS[mode]) {
          expect(contrast(tokens[mode].palette[key], ground), `${mode} ${key} on ${ground}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('text on the 16% fill is at least 7:1', () => {
    for (const key of COLOUR_KEYS) {
      const lightFill = composite(tokens.light.palette[key], '#FFFFFF', 0.16);
      const darkFill = composite(tokens.dark.palette[key], '#1F1F1F', 0.16);
      expect(contrast('#111111', lightFill), `light ${key}`).toBeGreaterThanOrEqual(7);
      expect(contrast('#F5F5F5', darkFill), `dark ${key}`).toBeGreaterThanOrEqual(7);
    }
  });

  it('closest pair floors', () => {
    for (const mode of MODES) {
      for (const vision of Object.keys(FLOORS) as Vision[]) {
        for (const [a, b] of pairs()) {
          const d = deltaE2000(tokens[mode].palette[a], tokens[mode].palette[b], vision);
          expect(d, `${mode} ${vision} ${a}/${b}`).toBeGreaterThanOrEqual(FLOORS[vision]);
        }
      }
    }
  });

  it('no swatch near danger or accent', () => {
    for (const mode of MODES) {
      for (const key of COLOUR_KEYS) {
        const swatch = tokens[mode].palette[key];
        expect(deltaE2000(swatch, tokens[mode].danger, 'normal'), `${mode} ${key} / danger`).toBeGreaterThanOrEqual(15);
        expect(deltaE2000(swatch, '#FFC800', 'normal'), `${mode} ${key} / accent`).toBeGreaterThanOrEqual(15);
      }
    }
  });
});
