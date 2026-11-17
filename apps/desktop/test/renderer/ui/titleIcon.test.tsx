// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
// The phone app's icon file as text (`?raw`): the renderer tests are typed without Node, so there is no `node:fs` here.
import kotlinSource from '../../../../android/app/src/main/kotlin/dev/omni/pilot/ui/TitleIcons.kt?raw';
import { TitleIcon, type TitleIconName } from '../../../src/renderer/ui/TitleIcon';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

/** Each Windows icon and the name of the same icon in the phone app's `TitleIcons.kt`. */
const KOTLIN_NAME: Record<TitleIconName, string> = {
  home: 'Home',
  task_alt: 'TaskAlt',
  date_range: 'DateRange',
  group: 'Group',
  receipt_long: 'ReceiptLong',
  badge: 'Badge',
  place: 'Place',
  notifications: 'Notifications',
  settings: 'Settings',
  wb_twilight: 'WbTwilight',
  wb_sunny: 'WbSunny',
  nights_stay: 'NightsStay',
  bedtime: 'Bedtime',
};
const NAMES = Object.keys(KOTLIN_NAME) as TitleIconName[];

/** The path strings of one icon in `TitleIcons.kt`, in order: the quoted lines of its `by lazy` block after its name. */
function kotlinPaths(source: string, kotlinName: string): string[] {
  const opening = `val ${kotlinName}: ImageVector by lazy {`;
  const start = source.indexOf(opening);
  if (start < 0) throw new Error(`${opening} is not in TitleIcons.kt`);
  const end = source.indexOf('\n    }', start);
  const quoted = [...source.slice(start, end).matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
  if (quoted[0] !== kotlinName) throw new Error(`${kotlinName}: the block does not start with its name`);
  return quoted.slice(1);
}

function renderedPaths(name: TitleIconName): string[] {
  const svg = render(<TitleIcon name={name} />).querySelector('svg')!;
  return [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '');
}

describe('TitleIcon (D437)', () => {
  it.each(NAMES)('%s_renders_a_path', (name) => {
    const host = render(<TitleIcon name={name} />);
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('data-icon')).toBe(name);
    const paths = [...svg.querySelectorAll('path')];
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((p) => (p.getAttribute('d') ?? '').length > 0)).toBe(true);
  });

  it.each(NAMES)('%s_has_the_same_shape_as_the_phone_app', (name) => {
    expect(renderedPaths(name)).toEqual(kotlinPaths(kotlinSource, KOTLIN_NAME[name]));
  });
});
