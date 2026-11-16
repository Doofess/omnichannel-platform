// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { TitleIcon, type TitleIconName } from '../../../src/renderer/ui/TitleIcon';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

const NAMES: TitleIconName[] = ['home', 'task_alt', 'date_range', 'group', 'receipt_long', 'badge', 'place', 'notifications', 'settings'];

describe('TitleIcon (D437)', () => {
  it.each(NAMES)('%s_renders_a_path', (name) => {
    const host = render(<TitleIcon name={name} />);
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('data-icon')).toBe(name);
    const paths = [...svg.querySelectorAll('path')];
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((p) => (p.getAttribute('d') ?? '').length > 0)).toBe(true);
  });
});
