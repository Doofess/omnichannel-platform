import { fireEvent, screen } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { TimeChips } from '../../src/appointments/TimeChips';
import { WeekStrip } from '../../src/appointments/WeekStrip';
import { todayLocal, weekOf } from '../../src/appointments/time';
import { he, renderScreen } from '../screens/helpers';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const today = todayLocal();
const days = weekOf(today);

it('week strip shows seven days, today labelled, and none-days are not pressable', async () => {
  const onSelect = jest.fn();
  const marks = new Map<string, 'has' | 'none'>(days.map((d) => [d.toString(), 'none']));
  marks.set(days[2]!.toString(), 'has');
  await renderScreen(<WeekStrip days={days} selected={days[2]!} onSelect={onSelect} marks={marks} />);
  expect(screen.getAllByTestId(/^week-day-/)).toHaveLength(7);
  expect(screen.getAllByText(he('appointments.today'))).toHaveLength(days.some((d) => d.equals(today)) ? 1 : 0);
  await fireEvent.press(screen.getByTestId(`week-day-${days[0]!.toString()}`));
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getByTestId(`week-day-${days[0]!.toString()}`).props.accessibilityLabel).toContain(he('appointments.noTimes'));
  await fireEvent.press(screen.getByTestId(`week-day-${days[2]!.toString()}`));
  expect(onSelect).toHaveBeenCalledWith(days[2]);
});

it('week arrows show only when their handler is given', async () => {
  const next = jest.fn();
  await renderScreen(<WeekStrip days={days} selected={days[0]!} onSelect={jest.fn()} onNextWeek={next} />);
  expect(screen.queryByTestId('week-prev')).toBeNull();
  await fireEvent.press(screen.getByTestId('week-next'));
  expect(next).toHaveBeenCalled();
});

it('time chips show HH:MM in Jerusalem time and hide the draft label without showDraft', async () => {
  const onSelect = jest.fn();
  const starts = [
    { startsAt: Temporal.Instant.from('2026-10-27T07:00:00Z').toString(), state: 'published_locked' },
    { startsAt: Temporal.Instant.from('2026-10-27T07:30:00Z').toString(), state: 'draft' },
  ];
  await renderScreen(<TimeChips starts={starts} onSelect={onSelect} showDraft={false} />);
  expect(screen.getByTestId(`time-${starts[0]!.startsAt}`)).toBeTruthy();
  expect(screen.getByText('⁦09:00⁩')).toBeTruthy();
  expect(screen.queryByText(he('appointments.draftTag'))).toBeNull();
  await fireEvent.press(screen.getByTestId(`time-${starts[1]!.startsAt}`));
  expect(onSelect).toHaveBeenCalledWith(starts[1]!.startsAt);
});

it('time chips label a draft start with showDraft', async () => {
  const starts = [{ startsAt: Temporal.Instant.from('2026-10-27T07:30:00Z').toString(), state: 'draft' }];
  await renderScreen(<TimeChips starts={starts} onSelect={jest.fn()} showDraft />);
  expect(screen.getByText(he('appointments.draftTag'))).toBeTruthy();
});
