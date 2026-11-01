import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen } from '@testing-library/react-native';
import { StyleSheet, Text as RNText } from 'react-native';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { DayTimeline } from '../../src/appointments/DayTimeline';
import { todayLocal } from '../../src/appointments/time';
import { NextAppointmentCard } from '../../src/appointments/NextAppointmentCard';
import { OverlapSheet } from '../../src/appointments/OverlapSheet';
import { useWhenLines } from '../../src/appointments/useWhen';
import { Sheet } from '../../src/ui/Sheet';
import { formatWhen } from '../../src/ui/formatWhen';
import { renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';
import { appt, memberWithId } from './fixtures';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const START = '2026-10-26T14:00:00Z'; // 16:00 in Jerusalem, a Monday
const NUMERIC_DATE = /\d{1,2}\.\d{1,2}|\d{4}-\d{2}-\d{2}/;
const WORDED = /יום שני,.*26.*באוקטובר/;

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
});

it('F1: the details header says the day in words', async () => {
  await AsyncStorage.setItem('acting-role', 'member');
  mockApi.appointment.mockResolvedValue(appt('a1', START, { allowed_actions: [] }));
  await renderScreen(<AppointmentDetail id="a1" />, memberWithId);
  expect(await screen.findByText(WORDED)).toBeTruthy();
  expect(screen.queryByText(NUMERIC_DATE)).toBeNull();
});

it('F1: the Home card says the day in words', async () => {
  await renderScreen(<NextAppointmentCard appt={appt('a1', START) as never} />, memberWithId);
  expect(await screen.findByText(WORDED)).toBeTruthy();
  expect(screen.queryByText(NUMERIC_DATE)).toBeNull();
});

it('F1: the overlap sheet says the day in words', async () => {
  const c = { appointment_id: 'x', starts_at: START, ends_at: '2026-10-26T15:00:00Z', member_display_name: 'Dana' };
  await renderScreen(
    <OverlapSheet conflicts={[c] as never} pending={false} onConfirm={jest.fn()} onClose={jest.fn()} />,
    memberWithId,
  );
  expect(await screen.findByText(WORDED)).toBeTruthy();
  expect(screen.queryByText(NUMERIC_DATE)).toBeNull();
});

it('F1: formatWhen shows the day in words, with the time in an isolate', () => {
  const he = formatWhen('2026-10-26T14:00:00Z', 'he');
  expect(he).not.toMatch(NUMERIC_DATE);
  expect(he).toMatch(/26/);
  expect(he).toContain('⁦16:00⁩');
  expect(formatWhen('2026-10-26T14:00:00Z', 'en')).toMatch(/26 October/);
});

function Lines() {
  const lines = useWhenLines()(appt('a1', START) as never);
  return <RNText testID="lines">{lines[0]}</RNText>;
}
it('F2: the time range in the confirmation line is an LTR isolate', async () => {
  await renderScreen(<Lines />, memberWithId);
  expect(screen.getByTestId('lines').props.children).toContain('⁦16:00–17:00⁩');
});

it('F4: the shared sheet puts space between its message and its buttons', async () => {
  await renderScreen(
    <Sheet visible onClose={jest.fn()} title="x" testID="s">
      <RNText>message</RNText>
    </Sheet>,
    memberWithId,
  );
  const style = StyleSheet.flatten(screen.getByTestId('s-scroll').props.contentContainerStyle);
  expect(style?.gap).toBeGreaterThanOrEqual(12);
});

it('F5: day-view hour labels have room for their glyphs', async () => {
  await renderScreen(<DayTimeline day={todayLocal()} items={[]} onAppt={jest.fn()} />, memberWithId);
  const label = screen.getByTestId('hour-label-9');
  const style = StyleSheet.flatten(label.props.style);
  expect(style.lineHeight).toBeGreaterThanOrEqual(style.fontSize * 1.5);
  expect(style.marginTop).toBe(-style.lineHeight / 2);
  // Android cuts a child at its parent's edge: no ancestor may be shorter than the label (the re-walk found it inside a
  // 1 dp row, showing only the top of the digits)
  for (let node = label.parent; node; node = node.parent) {
    const height = StyleSheet.flatten(node.props.style)?.height;
    if (typeof height === 'number') expect(height).toBeGreaterThanOrEqual(style.lineHeight);
  }
});
