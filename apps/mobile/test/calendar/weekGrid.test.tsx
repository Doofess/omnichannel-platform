import type { StringKey } from '@omni/strings';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { START_HOUR } from '../../src/appointments/DayTimeline';
import { todayLocal, weekOf } from '../../src/appointments/time';
import { WeekGrid } from '../../src/calendar/WeekGrid';
import { he, isolated, renderScreen } from '../screens/helpers';
import { resetMocks } from '../screens/mocks';
import { appt, memberTrainerWithId } from '../appointments/fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => resetMocks());

// Sunday 1 November 2026 (Israel is back on winter time, +02:00).
const days = weekOf(Temporal.PlainDate.from('2026-11-04'));
const sunday10 = '2026-11-01T08:00:00Z';
const english = { ...memberTrainerWithId, language: 'en' as const, form_of_address: 'prefer_not_to_say' };
const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe.each([
  ['Hebrew', undefined],
  ['English', english],
])('Review Focus 2 in %s', (_name, me) => {
  it('Sunday is the first column and the rows are not reversed', async () => {
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />, me);
    expect(screen.getAllByTestId(/^week-col-/).map((n) => n.props.testID)).toEqual(
      days.map((d) => `week-col-${d.toString()}`),
    );
    expect(screen.getAllByTestId(/^week-col-/)[0]!.props.testID).toBe('week-col-2026-11-01');
    // RN flips a plain row with the layout direction: Sunday and the hour column sit at the start edge in both.
    expect(style('week-head-row').flexDirection).toBe('row');
    expect(style('week-body-row').flexDirection).toBe('row');
    expect(screen.getByTestId('week-body-row').children[0]).toBe(screen.getByTestId('week-hours'));
  });
});

it('a 10:00 block sits (10 - START_HOUR) x 48 px down and is one hour tall', async () => {
  await renderScreen(<WeekGrid days={days} appts={[appt('a1', sunday10)]} onAppt={jest.fn()} onDay={jest.fn()} />);
  const s = style('week-appt-a1');
  expect(s.top).toBe((10 - START_HOUR) * 48);
  expect(s.height).toBe(48);
});

it('pressing a block opens the appointment and pressing a heading opens that day', async () => {
  const onAppt = jest.fn();
  const onDay = jest.fn();
  await renderScreen(<WeekGrid days={days} appts={[appt('a1', sunday10)]} onAppt={onAppt} onDay={onDay} />);
  await fireEvent.press(screen.getByTestId('week-appt-a1'));
  expect(onAppt).toHaveBeenCalledWith('a1');
  await fireEvent.press(screen.getByTestId('week-col-2026-11-03'));
  expect(onDay).toHaveBeenCalledWith(days[2]);
});

it('the start time shows inside a block only when it is at least 24 px tall', async () => {
  const short = appt('s1', '2026-11-02T08:00:00Z', { ends_at: '2026-11-02T08:15:00Z' });
  await renderScreen(<WeekGrid days={days} appts={[appt('a1', sunday10), short]} onAppt={jest.fn()} onDay={jest.fn()} />);
  expect(within(screen.getByTestId('week-appt-a1')).getByText(isolated('10:00'))).toBeTruthy();
  expect(within(screen.getByTestId('week-appt-s1')).queryByText(isolated('10:00'))).toBeNull();
});

it('a short block is at least 32 px tall, starts at its own time and has a hit slop that reaches 44 px', async () => {
  const short = appt('s1', '2026-11-02T08:00:00Z', { ends_at: '2026-11-02T08:30:00Z' });
  await renderScreen(<WeekGrid days={days} appts={[short]} onAppt={jest.fn()} onDay={jest.fn()} />);
  const s = style('week-appt-s1');
  expect(s.height).toBeGreaterThanOrEqual(32);
  expect(s.top).toBe((10 - START_HOUR) * 48);
  const slop = screen.getByTestId('week-appt-s1').props.hitSlop as { top: number; bottom: number };
  expect(slop).toBeTruthy();
  expect(s.height + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
});

it('two short blocks that would overlap at the minimum height sit side by side instead', async () => {
  const a = appt('p1', '2026-11-02T08:00:00Z', { ends_at: '2026-11-02T08:15:00Z' });
  const b = appt('p2', '2026-11-02T08:20:00Z', { ends_at: '2026-11-02T08:35:00Z' });
  await renderScreen(<WeekGrid days={days} appts={[a, b]} onAppt={jest.fn()} onDay={jest.fn()} />);
  expect(style('week-appt-p1').width).toBe('50%');
  expect(style('week-appt-p2').width).toBe('50%');
});

it('a staff block says the type, the time and the member', async () => {
  await renderScreen(<WeekGrid days={days} appts={[appt('a1', sunday10)]} onAppt={jest.fn()} onDay={jest.fn()} />);
  const label = screen.getByTestId('week-appt-a1').props.accessibilityLabel as string;
  expect(label).toContain('אימון אישי');
  expect(label).toContain('10:00–11:00');
  expect(label).toContain('Dana');
});

it('a block for a member names the provider, not the member', async () => {
  await renderScreen(
    <WeekGrid days={days} appts={[appt('a1', sunday10)]} viewer="member" onAppt={jest.fn()} onDay={jest.fn()} />,
  );
  const label = screen.getByTestId('week-appt-a1').props.accessibilityLabel as string;
  expect(label).toContain('Noa');
  expect(label).not.toContain('Dana');
});

it('overlapping blocks share the column side by side', async () => {
  const other = appt('a2', '2026-11-01T08:30:00Z');
  await renderScreen(<WeekGrid days={days} appts={[appt('a1', sunday10), other]} onAppt={jest.fn()} onDay={jest.fn()} />);
  expect(style('week-appt-a1').width).toBe('50%');
  expect(style('week-appt-a2').width).toBe('50%');
  expect(style('week-appt-a1').start).toBe('0%');
  expect(style('week-appt-a2').start).toBe('50%');
});

it('headings give the date in words as a button, and only today says so', async () => {
  const now = todayLocal();
  await renderScreen(<WeekGrid days={weekOf(now)} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
  for (const d of weekOf(now)) {
    const head = screen.getByTestId(`week-col-${d.toString()}`);
    expect(head.props.accessibilityRole).toBe('button');
    expect(head.props.accessibilityLabel).toContain(he(`calendar.month.${d.month}` as StringKey));
    expect(head.props.accessibilityLabel.includes(he('appointments.today'))).toBe(d.equals(now));
  }
});

it('appointments outside the visible hours are counted, not lost', async () => {
  const late = appt('late', '2026-11-02T21:30:00Z', { ends_at: '2026-11-02T21:50:00Z' });
  const early = appt('early', '2026-11-02T01:00:00Z');
  await renderScreen(<WeekGrid days={days} appts={[late, early]} onAppt={jest.fn()} onDay={jest.fn()} />);
  expect(screen.getByTestId('week-hidden-after')).toHaveTextContent(he('appointments.hiddenAfter', { n: 1 }));
  expect(screen.getByTestId('week-hidden-before')).toHaveTextContent(he('appointments.hiddenBefore', { n: 1 }));
});
