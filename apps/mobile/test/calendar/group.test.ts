import { groupByDay } from '../../src/calendar/group';
import { appt } from '../appointments/fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const a = (id: string, at: string) => appt(id, at) as never;

it('groups by the local start date in the order given, across midnight Asia/Jerusalem', () => {
  const out = groupByDay([
    a('a', '2026-11-02T10:00:00Z'),
    a('b', '2026-11-02T22:30:00Z'),
    a('c', '2026-11-03T07:00:00Z'),
    a('d', '2026-11-04T07:00:00Z'),
  ]);
  expect(out.map((g) => [g.day.toString(), g.items.map((i) => i.id)])).toEqual([
    ['2026-11-02', ['a']],
    ['2026-11-03', ['b', 'c']],
    ['2026-11-04', ['d']],
  ]);
});

it('keeps a descending list descending and returns nothing for nothing', () => {
  const out = groupByDay([a('h2', '2026-10-20T07:00:00Z'), a('h1', '2026-10-19T07:00:00Z')]);
  expect(out.map((g) => g.day.toString())).toEqual(['2026-10-20', '2026-10-19']);
  expect(groupByDay([])).toEqual([]);
});
