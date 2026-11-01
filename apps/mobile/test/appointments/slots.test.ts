import type { FreeWindow } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { startsByDay } from '../../src/appointments/slots';

const now = Temporal.Instant.from('2026-10-25T08:00:00Z');
const win = (starts_at: string, ends_at: string, state = 'published_locked'): FreeWindow => ({
  period_id: 'p1',
  state,
  period_version: 1,
  starts_at,
  ends_at,
});

describe('startsByDay', () => {
  it('offers half-hour starts that fit the window, keyed by the Jerusalem date', () => {
    // 08:00-10:00 local on 2026-11-01 (UTC+2).
    const map = startsByDay([win('2026-11-01T06:00:00Z', '2026-11-01T08:00:00Z')], 60, now);
    expect([...map.keys()]).toEqual(['2026-11-01']);
    expect(map.get('2026-11-01')!.map((s) => s.startsAt)).toEqual([
      '2026-11-01T06:00:00Z',
      '2026-11-01T06:30:00Z',
      '2026-11-01T07:00:00Z',
    ]);
  });

  it('keeps the window state, including draft', () => {
    const map = startsByDay([win('2026-11-01T06:00:00Z', '2026-11-01T07:00:00Z', 'draft')], 30, now);
    expect(map.get('2026-11-01')!.every((s) => s.state === 'draft')).toBe(true);
  });
});
