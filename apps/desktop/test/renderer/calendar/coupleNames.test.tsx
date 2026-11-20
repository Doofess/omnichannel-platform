import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { at, chipsIn, chooseView, mount, serve } from './viewsFixtures';

beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// 14 Oct 2026 is a Wednesday, inside the week and day shown by the fixtures' initial day.
const START = '2026-10-14T05:00:00Z';
const block = (host: ParentNode) => host.querySelector<HTMLElement>('.ab[data-appt]')!;

describe.each(['day', 'week'] as const)('%s view names a couples session by both partners', (view) => {
  it('shows both names, joined with " + ", in the block and its accessible name', async () => {
    serve([at(START, 'Yossi', 'S1', { partner_display_name: 'Danny' })]);
    const host = mount({ initialDay: '2026-10-14' });
    await flush();
    await chooseView(host, view);
    expect(block(host).querySelector('.ab-name')!.textContent).toBe('Yossi + Danny');
    expect(block(host).getAttribute('aria-label')).toContain('Yossi + Danny');
  });

  it('leaves a session without a partner as it was', async () => {
    serve([at(START, 'Yossi')]);
    const host = mount({ initialDay: '2026-10-14' });
    await flush();
    await chooseView(host, view);
    expect(block(host).querySelector('.ab-name')!.textContent).toBe('Yossi');
    expect(block(host).getAttribute('aria-label')).toMatch(/^Yossi, /);
  });

  it('shows a dash when neither name is known', async () => {
    serve([at(START, 'x', 'S1', { member: { id: 'm1' } })]);
    const host = mount({ initialDay: '2026-10-14' });
    await flush();
    await chooseView(host, view);
    expect(block(host).querySelector('.ab-name')!.textContent).toBe('—');
  });
});

describe('month view names a couples session by both partners', () => {
  const chip = (host: ParentNode) => chipsIn(host, '2026-10-14')[0]!;

  it('shows both names in the chip and its accessible name', async () => {
    serve([at(START, 'Yossi', 'S1', { partner_display_name: 'Danny' })]);
    const host = mount({ initialDay: '2026-10-14' });
    await flush();
    await chooseView(host, 'month');
    expect(chip(host).querySelector('[data-chip-name]')!.textContent).toBe('Yossi + Danny');
    expect(chip(host).getAttribute('aria-label')).toMatch(/^Yossi \+ Danny, /);
  });

  it('leaves a session without a partner as it was', async () => {
    serve([at(START, 'Yossi')]);
    const host = mount({ initialDay: '2026-10-14' });
    await flush();
    await chooseView(host, 'month');
    expect(chip(host).querySelector('[data-chip-name]')!.textContent).toBe('Yossi');
    expect(chip(host).getAttribute('aria-label')).toMatch(/^Yossi, /);
  });
});
