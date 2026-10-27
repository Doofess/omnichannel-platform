import { it, expect } from 'vitest';
import type { LayoutItem } from '../src/layout.js';
import { lanesOf } from '../src/lanes.js';

const item = (id: string, top: number, height: number): LayoutItem => ({
  kind: 'appt',
  id,
  top,
  height,
  startsAt: '2026-11-01T08:00:00Z',
  endsAt: '2026-11-01T09:00:00Z',
});

const byId = (items: LayoutItem[]) => Object.fromEntries(lanesOf(items).map((l) => [l.item.id, [l.lane, l.lanes]]));

it('two overlapping blocks take lanes 0 and 1 of 2, a later one is alone', () => {
  expect(byId([item('a', 0, 48), item('b', 24, 48), item('c', 200, 48)])).toEqual({ a: [0, 2], b: [1, 2], c: [0, 1] });
});

it('blocks that only touch do not share a lane', () => {
  expect(byId([item('a', 0, 48), item('b', 48, 48)])).toEqual({ a: [0, 1], b: [0, 1] });
});

it('a chain shares one width, and a freed lane is reused', () => {
  // a overlaps b, b overlaps c, a does not overlap c: c goes back to lane 0 under the same two-lane cluster.
  expect(byId([item('a', 0, 48), item('b', 24, 48), item('c', 60, 48)])).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2] });
});

it('returns every block, ordered by top, whatever the input order', () => {
  expect(lanesOf([item('b', 100, 10), item('a', 0, 10)]).map((l) => l.item.id)).toEqual(['a', 'b']);
});
