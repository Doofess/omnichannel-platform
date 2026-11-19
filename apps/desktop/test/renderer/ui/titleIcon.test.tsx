// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
// The phone app's icon file as text (`?raw`): the renderer tests are typed without Node, so there is no `node:fs` here.
import kotlinSource from '../../../../android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt?raw';
import { Icon, MIRRORS_IN_RTL } from '../../../src/renderer/ui/Icon';
import { ICONS, type IconName } from '../../../src/renderer/ui/icons';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

const NAMES = Object.keys(ICONS) as IconName[];

/** The Phosphor kebab name as the phone app writes it: `calendar-dots` is `CalendarDots`. */
function kotlinName(name: string): string {
  return name
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
}

/** The tone and outline strings of one icon in `AppIcons.kt`: the quoted strings of its `by lazy` block after its name. */
function kotlinPaths(source: string, name: string): { tone: string; line: string } {
  const opening = `val ${name}: ImageVector by lazy {`;
  const start = source.indexOf(opening);
  if (start < 0) throw new Error(`${opening} is not in AppIcons.kt`);
  const end = source.indexOf('\n    }', start);
  const quoted = [...source.slice(start, end).matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
  if (quoted.length !== 3 || quoted[0] !== name) throw new Error(`${name}: the block is not a name, a tone and an outline`);
  return { tone: quoted[1]!, line: quoted[2]! };
}

describe('Icon (D445)', () => {
  it.each(NAMES)('%s_renders_its_tone_and_outline', (name) => {
    const host = render(<Icon name={name} />);
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('data-icon')).toBe(name);
    expect(svg.getAttribute('viewBox')).toBe('0 0 256 256');
    const paths = [...svg.querySelectorAll('path')];
    expect(paths).toHaveLength(2);
    expect(paths[0]!.getAttribute('opacity')).toBe('0.2');
    expect(paths[1]!.hasAttribute('opacity')).toBe(false);
    expect(paths.every((p) => (p.getAttribute('d') ?? '').length > 0)).toBe(true);
  });

  it.each(NAMES)('%s_without_its_tone_draws_the_outline_alone', (name) => {
    const svg = render(<Icon name={name} tone={false} />).querySelector('svg')!;
    const paths = [...svg.querySelectorAll('path')];
    expect(paths).toHaveLength(1);
    expect(paths[0]!.getAttribute('d')).toBe(ICONS[name].line);
    expect(paths[0]!.hasAttribute('opacity')).toBe(false);
  });

  it.each(NAMES)('%s_has_the_same_shape_as_the_phone_app', (name) => {
    expect(ICONS[name]).toEqual(kotlinPaths(kotlinSource, kotlinName(name)));
  });

  it.each(NAMES)('%s_mirrors_in_rtl_on_windows_exactly_when_it_does_on_the_phone', (name) => {
    const start = kotlinSource.indexOf(`val ${kotlinName(name)}: ImageVector by lazy {`);
    const block = kotlinSource.slice(start, kotlinSource.indexOf('\n    }', start));
    expect(MIRRORS_IN_RTL.has(name)).toBe(block.includes('autoMirror = true'));
    const svg = render(<Icon name={name} />).querySelector('svg')!;
    expect(svg.getAttribute('data-mirror') === 'rtl').toBe(MIRRORS_IN_RTL.has(name));
  });

  it('the_two_apps_list_the_same_icons', () => {
    const kotlinNames = [...kotlinSource.matchAll(/^\s*val (\w+): ImageVector by lazy/gm)].map((m) => m[1]!);
    expect(kotlinNames).toHaveLength(37);
    expect(NAMES).toHaveLength(37);
    expect([...kotlinNames].sort()).toEqual(NAMES.map(kotlinName).sort());
  });
});
