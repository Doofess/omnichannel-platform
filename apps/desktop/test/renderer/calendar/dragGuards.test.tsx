import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PX_PER_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { blockOf, clickEl, colX, drag, mountWeek, moveDialog, setup, stubGrid, yAt } from './dragFixtures';

// Review Focus 3: a drop must open nothing that cannot be done. The block A1 is Monday 26 Oct 09:00-10:00 Jerusalem
// (07:00Z-08:00Z). A drag starts only for a block that may move now: allowed `move` in its row, in the future unless
// the acting role is a manager (D141: only a manager moves a started appointment), and not the open one when the
// details pane's fresh re-read has no `move`.
const TOP = yAt(9);

beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function ready(now: string, props: Parameters<typeof mountWeek>[0] = {}, opts: Parameters<typeof setup>[0] = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  setup(opts);
  const host = mountWeek(props);
  await flush();
  stubGrid(host);
  return host;
}
const dragDown = (host: HTMLElement) => drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(1), y: TOP + 2 + PX_PER_HOUR }]);

describe('which blocks can be dragged', () => {
  it('a trainer cannot drag a block that has started, even when its row still says move', async () => {
    const host = await ready('2026-10-26T07:30:00Z', { roles: ['trainer'], ownStaffId: 'S1' });
    expect(blockOf(host).dataset.draggable).toBeUndefined();
    await dragDown(host);
    expect(moveDialog(host)).toBeNull();
  });

  it('a trainer can drag a block that is still ahead', async () => {
    const host = await ready('2026-10-26T06:30:00Z', { roles: ['trainer'], ownStaffId: 'S1' });
    expect(blockOf(host).dataset.draggable).toBe('true');
  });

  it('a manager can drag a block that has started (D141)', async () => {
    const host = await ready('2026-10-26T07:30:00Z', { roles: ['manager'] });
    expect(blockOf(host).dataset.draggable).toBe('true');
    await dragDown(host);
    expect(moveDialog(host)).not.toBeNull();
  });

  it('a fitness manager can drag a block that has started (appointments.correct_after_start)', async () => {
    const host = await ready('2026-10-26T07:30:00Z', { roles: ['fitness_manager'] });
    expect(blockOf(host).dataset.draggable).toBe('true');
  });

  it('a receptionist cannot drag a block that has started', async () => {
    const host = await ready('2026-10-26T07:30:00Z', { roles: ['receptionist'] });
    expect(blockOf(host).dataset.draggable).toBeUndefined();
  });

  it('the block open in the details pane cannot be dragged once its fresh re-read lacks move', async () => {
    const host = await ready('2026-10-20T08:00:00Z', {}, { allowed: ['cancel'] });
    expect(blockOf(host).dataset.draggable).toBe('true'); // the row says move
    await clickEl(blockOf(host));
    await flush();
    expect(host.querySelector('[data-testid="detail-pane"]')).not.toBeNull();
    expect(blockOf(host).dataset.draggable).toBeUndefined(); // the re-read says it cannot
    await dragDown(host);
    expect(moveDialog(host)).toBeNull();
  });
});
