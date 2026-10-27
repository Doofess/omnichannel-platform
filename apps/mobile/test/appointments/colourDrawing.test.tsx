import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { AppointmentRow } from '../../src/appointments/AppointmentRow';
import { DayTimeline } from '../../src/appointments/DayTimeline';
import { layoutDay } from '../../src/appointments/layout';
import { WeekGrid } from '../../src/calendar/WeekGrid';
import { Temporal } from 'temporal-polyfill';
import { he, renderScreen } from '../screens/helpers';
import { resetMocks } from '../screens/mocks';
import { appt, memberWithId } from './fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => resetMocks());

const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
const orange = { key: 'orange' as const, source: 'type' as const };
const when = '2026-11-01T08:00:00Z';

describe('AppointmentRow colour', () => {
  it('draws the swatch bar and the 16 percent tint', async () => {
    const a = appt('a1', when, { colour: orange }) as never;
    await renderScreen(<AppointmentRow appt={a} viewer="staff" onPress={jest.fn()} />, memberWithId);
    expect(flat('appt-bar-a1').backgroundColor).toBe('#D55E00');
    expect(flat('appt-bar-a1').width).toBe(4);
    expect(flat('appt-row-a1').backgroundColor).toBe('#D55E0029');
  });

  it('draws a cancelled row neutral, struck through, with the word', async () => {
    const a = appt('a2', when, { colour: orange, status: 'cancelled' }) as never;
    await renderScreen(<AppointmentRow appt={a} viewer="staff" onPress={jest.fn()} />, memberWithId);
    const bar = flat('appt-bar-a2');
    expect(bar.backgroundColor).not.toBe('#D55E00');
    expect(bar.borderStyle).toBe('dashed');
    expect(flat('appt-row-a2').backgroundColor).toBe('#F5F5F3');
    expect(flat('appt-title-a2').textDecorationLine).toBe('line-through');
    expect(screen.getByText(he('appointments.cancelled'))).toBeTruthy();
    expect(flat('appt-row-a2').opacity).toBeUndefined();
  });
});

describe('DayTimeline and WeekGrid colour', () => {
  const day = Temporal.PlainDate.from('2026-11-01');
  const a = appt('a3', when, { colour: orange }) as never;

  it('DayTimeline block uses the swatch bar and tint', async () => {
    const layout = layoutDay(day, [a], [], { startHour: 6, endHour: 23, pxPerHour: 64 });
    await renderScreen(<DayTimeline day={day} items={layout.items} onAppt={jest.fn()} />, memberWithId);
    expect(flat('appt-block-a3').backgroundColor).toBe('#D55E0029');
    expect(flat('appt-block-bar-a3').backgroundColor).toBe('#D55E00');
  });

  it('WeekGrid block uses the swatch edge and tint', async () => {
    const days = Array.from({ length: 7 }, (_, i) => day.add({ days: i }));
    await renderScreen(<WeekGrid days={days} appts={[a]} onAppt={jest.fn()} onDay={jest.fn()} />, memberWithId);
    expect(flat('week-appt-a3').backgroundColor).toBe('#D55E0029');
    expect(flat('week-appt-a3').borderStartColor).toBe('#D55E00');
  });
});
