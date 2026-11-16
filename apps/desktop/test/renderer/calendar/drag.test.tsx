import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PX_PER_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { dialogOf } from '../appointments/bookFixtures';
import {
  blockOf, clickEl, colX, drag, escape, ghostOf, he, mountWeek, moveDialog, pointer, pressed, setup, stubGrid, window2, yAt,
} from './dragFixtures';

// The week of Sunday 25 Oct 2026 (25 h day). The block A1 is Monday 26 Oct 09:00-10:00 Jerusalem (07:00Z, UTC+2).
// Column 1 is Monday. Rects are stubbed from x = 0 with 100 px columns; a grab at the top of the block keeps offset 0.
const TOP = yAt(9);
const detailPane = (host: ParentNode) => host.querySelector('[data-testid="detail-pane"]');

beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function ready(opts: Parameters<typeof setup>[0] = {}, rtl = false) {
  const s = setup(opts);
  const host = mountWeek({}, rtl ? he : undefined);
  await flush();
  stubGrid(host, rtl);
  return { ...s, host };
}

describe('drag a block to move it', () => {
  it('dragging a 09:00 block down one hour opens MoveDialog at 10:00 the same day', async () => {
    const { host } = await ready({ windows: [window2('2026-10-26T07:00:00Z', '2026-10-26T10:00:00Z')] });
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(1), y: TOP + 2 + PX_PER_HOUR }]);
    expect(moveDialog(host)).not.toBeNull();
    expect(pressed(host, '.week-day[data-day="2026-10-26"]')).toBe('true');
    expect(pressed(host, '[data-time="2026-10-26T08:00:00Z"]')).toBe('true');
  });

  it('dragging to the next column opens it on that day', async () => {
    const { host } = await ready({ windows: [window2('2026-10-27T07:00:00Z', '2026-10-27T09:00:00Z')] });
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    expect(moveDialog(host)).not.toBeNull();
    expect(pressed(host, '.week-day[data-day="2026-10-27"]')).toBe('true');
    expect(pressed(host, '[data-time="2026-10-27T07:00:00Z"]')).toBe('true');
  });

  it('in Hebrew (RTL) dragging toward the left edge moves to the later day', async () => {
    // Right to left the columns run Sunday at the right edge to Saturday at the left: the x order is reversed.
    const { host } = await ready({ windows: [window2('2026-10-27T07:00:00Z', '2026-10-27T09:00:00Z')] }, true);
    await drag(blockOf(host), { x: colX(1, true), y: TOP + 2 }, [{ x: colX(1, true) - 100, y: TOP + 2 }]);
    expect(host.querySelector('dialog')).not.toBeNull();
    expect(pressed(host, '.week-day[data-day="2026-10-27"]')).toBe('true');
    expect(pressed(host, '[data-time="2026-10-27T07:00:00Z"]')).toBe('true');
  });

  it('a 3 px move is a click (details open, no dialog)', async () => {
    const { host } = await ready();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(1) + 3, y: TOP + 2 }]);
    expect(ghostOf(host)).toBeNull();
    await clickEl(blockOf(host));
    await flush();
    expect(moveDialog(host)).toBeNull();
    expect(detailPane(host)).not.toBeNull();
  });

  it('a click after a drag does not open the details, and a drag does not open the new-appointment dialog', async () => {
    const { host } = await ready({ windows: [window2('2026-10-27T07:00:00Z', '2026-10-27T09:00:00Z')] });
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    await clickEl(blockOf(host)); // the click the browser sends after the release
    await clickEl(host.querySelector('.tg-col[data-day="2026-10-27"]')!);
    await flush();
    expect(detailPane(host)).toBeNull();
    expect(dialogOf(host)).toBeNull(); // the "Book an appointment" dialog
    expect(moveDialog(host)).not.toBeNull();
  });

  it('while dragging, the ghost shows the target day and HH:MM, left to right', async () => {
    const { host } = await ready();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 + PX_PER_HOUR }], false);
    const ghost = ghostOf(host)!;
    expect(ghost).not.toBeNull();
    expect(ghost.closest<HTMLElement>('[data-day]')!.dataset.day).toBe('2026-10-27');
    expect(ghost.querySelector('bdi[dir="ltr"]')?.textContent).toBe('10:00');
    await pointer(blockOf(host), 'pointerup', colX(2), TOP + 58);
    await flush();
    expect(ghostOf(host)).toBeNull();
  });

  it('Esc cancels the drag and leaves the open details alone', async () => {
    const { host } = await ready();
    await clickEl(blockOf(host));
    await flush();
    expect(detailPane(host)).not.toBeNull();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 + PX_PER_HOUR }], false);
    expect(ghostOf(host)).not.toBeNull();
    await escape();
    expect(ghostOf(host)).toBeNull();
    await pointer(blockOf(host), 'pointerup', colX(2), TOP + 58);
    await flush();
    expect(moveDialog(host)).toBeNull();
    expect(detailPane(host)).not.toBeNull(); // Esc did not also close the pane
    await escape(); // no drag now: Esc closes the pane as before
    expect(detailPane(host)).toBeNull();
  });

  it('a release outside the grid cancels', async () => {
    const { host } = await ready();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 + PX_PER_HOUR }], false);
    expect(ghostOf(host)).not.toBeNull();
    await pointer(blockOf(host), 'pointermove', -40, TOP + 58);
    expect(ghostOf(host)).toBeNull();
    await pointer(blockOf(host), 'pointerup', -40, TOP + 58);
    await flush();
    expect(moveDialog(host)).toBeNull();
    // Below the last hour line is outside too.
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: yAt(23) + 30 }]);
    expect(moveDialog(host)).toBeNull();
  });

  it('a drop on the same start opens nothing', async () => {
    const { host } = await ready();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(1), y: TOP + 2 + PX_PER_HOUR }, { x: colX(1), y: TOP + 2 + 10 }]);
    expect(moveDialog(host)).toBeNull();
    expect(detailPane(host)).toBeNull();
  });

  it('a cancelled block or one without move cannot be dragged', async () => {
    const cancelled = await ready({ row: { status: 'cancelled', allowed_actions: ['move'] } });
    expect(blockOf(cancelled.host).dataset.draggable).toBeUndefined();
    await drag(blockOf(cancelled.host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }], false);
    expect(ghostOf(cancelled.host)).toBeNull();
    await pointer(blockOf(cancelled.host), 'pointerup', colX(2), TOP + 2);
    expect(moveDialog(cancelled.host)).toBeNull();
    cleanup();

    const noMove = await ready({ row: { allowed_actions: ['cancel'] } });
    expect(blockOf(noMove.host).dataset.draggable).toBeUndefined();
    await drag(blockOf(noMove.host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    expect(ghostOf(noMove.host)).toBeNull();
    expect(moveDialog(noMove.host)).toBeNull();
  });

  it('a block whose fresh re-read lacks move opens the dialog but sends nothing', async () => {
    // The row is stale (it says move); MoveDialog re-reads and refuses.
    const { host, call } = await ready({ allowed: ['cancel'] });
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    const d = moveDialog(host)!;
    expect(d).not.toBeNull();
    expect(d.textContent).toContain('You are not allowed to do this');
    expect(d.querySelector('[data-time], textarea')).toBeNull();
    expect(call.mock.calls.filter((c) => c[0] === 'moveAppointment')).toHaveLength(0);
  });

  it('a past block for a trainer cannot be dragged; for a manager it can', async () => {
    // The server omits move for a started appointment unless the caller is a manager (D141): the row decides.
    const past = { starts_at: '2026-10-19T07:00:00Z', ends_at: '2026-10-19T08:00:00Z' };
    setup({ row: { ...past, allowed_actions: [] } });
    const host = mountWeek({ roles: ['trainer'], initialDay: '2026-10-19' });
    await flush();
    stubGrid(host);
    expect(blockOf(host).dataset.draggable).toBeUndefined();
    await drag(blockOf(host), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    expect(moveDialog(host)).toBeNull();
    cleanup();

    setup({ row: { ...past, allowed_actions: ['move'] }, windows: [window2('2026-10-20T07:00:00Z', '2026-10-20T09:00:00Z')] });
    const mgr = mountWeek({ roles: ['manager'], initialDay: '2026-10-19' });
    await flush();
    stubGrid(mgr);
    expect(blockOf(mgr).dataset.draggable).toBe('true');
    await drag(blockOf(mgr), { x: colX(1), y: TOP + 2 }, [{ x: colX(2), y: TOP + 2 }]);
    expect(moveDialog(mgr)).not.toBeNull();
  });

  it('a 22:30 drop of a 60-minute block clamps to 22:00', async () => {
    const { host } = await ready({ windows: [window2('2026-10-26T20:00:00Z', '2026-10-26T22:00:00Z')] });
    await drag(blockOf(host), { x: colX(1), y: TOP }, [{ x: colX(1), y: yAt(22, 30) }]);
    expect(moveDialog(host)).not.toBeNull();
    expect(pressed(host, '[data-time="2026-10-26T20:00:00Z"]')).toBe('true'); // 22:00 at UTC+2
  });
});
