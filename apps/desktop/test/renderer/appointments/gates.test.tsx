import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { booked, installBookApi, mountCalendar, must } from './bookFixtures';

// D335: hand-off follows appointments.manage_workouts (a trainer's own session stays relational, by role).
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function handoffShown(role: StaffRole): Promise<boolean> {
  installBookApi({
    calendar: () => [booked('A1', { version: 1, allowed_actions: ['move'] })],
    appointment: () => booked('A1', { version: 7, allowed_actions: ['move'] }),
  });
  const host = mountCalendar({ roles: [role], role, ownStaffId: 'S1' });
  await flush();
  await click(must(host.querySelector('[data-appt="A1"]'), 'block'));
  await flush();
  const pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
  const shown = buttonByText(pane, 'Hand off to another trainer') !== null;
  cleanup();
  return shown;
}

describe('hand-off by permission', () => {
  it.each([
    ['trainer', true],
    ['manager', true],
    ['vice_manager', true],
    ['fitness_manager', true],
    ['area_manager', true],
    ['chain_admin', true],
    ['receptionist', false],
    ['consultant', false],
  ] as const)('%s: %s', async (role, shown) => {
    expect(await handoffShown(role)).toBe(shown);
  });
});
