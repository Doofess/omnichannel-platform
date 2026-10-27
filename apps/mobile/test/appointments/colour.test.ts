import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { swatch, tint } from '../../src/appointments/colour';
import { tokens } from '../../src/theme/tokens';

describe('swatch and tint', () => {
  it('reads the palette of the theme', () => {
    expect(swatch(tokens.light, 'blue')).toBe('#2B8FD0');
    expect(swatch(tokens.dark, 'blue')).toBe('#8FD0F5');
    expect(swatch(tokens.light, 'graphite')).toBe('#5F6368');
    expect(swatch(tokens.dark, 'berry')).toBe('#D38BC6');
  });

  it('tints a hex at 16 percent as an 8-digit hex', () => {
    expect(tint('#2B8FD0', 0.16)).toBe('#2B8FD029');
  });
});

describe('no hex from the type', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : [];
    });

  it('no source file reads type.color or color_snapshot', () => {
    const bad = walk(join(__dirname, '../../src')).filter((p) => /\.color|color_snapshot/.test(readFileSync(p, 'utf8')) && /type\.color|color_snapshot/.test(readFileSync(p, 'utf8')));
    expect(bad).toEqual([]);
  });
});
