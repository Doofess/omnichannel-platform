import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import type { ActingRole } from '@omni/api-client';
import { AppointmentList } from '../appointments/AppointmentList';
import { MemberListView, MemberTop } from '../appointments/MemberAppointments';
import { ProviderPicker, useProviderChoice } from '../appointments/ProviderPicker';
import { StaffDayView } from '../appointments/StaffCalendar';
import { addDays, rangeOf, todayLocal, weekOf, type PlainDate } from '../appointments/time';
import { useErrorText } from '../auth/errors';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { useDateText } from './dates';
import { DayPane } from './DayPane';
import { MonthGrid } from './MonthGrid';
import { useRangeAppointments } from './useRangeAppointments';
import { ViewSwitch } from './ViewSwitch';
import { useCalendarView, type CalendarView } from './viewPref';
import { WeekGrid } from './WeekGrid';

const parseDay = (s: string | undefined): PlainDate | null => {
  if (!s) return null;
  try {
    return Temporal.PlainDate.from(s);
  } catch {
    return null;
  }
};

/** The one date every view shares (ruling 10); the `day` route param, such as the day just booked, selects it. */
function useSelectedDay(day: string | undefined) {
  const [selected, setSelected] = useState(() => parseDay(day) ?? todayLocal());
  useEffect(() => {
    const d = parseDay(day);
    if (d) setSelected(d);
  }, [day]);
  return [selected, setSelected] as const;
}

/**
 * The view on show. The remembered choice only changes when the person picks a view; opening a day from the week or
 * the month shows the Day view without replacing what they chose.
 */
function useShownView(role: ActingRole) {
  const [remembered, remember, ready] = useCalendarView(role);
  const [drilled, setDrilled] = useState(false);
  const choose = useCallback(
    (v: CalendarView) => {
      setDrilled(false);
      remember(v);
    },
    [remember],
  );
  const drill = useCallback(() => setDrilled(true), []);
  return { view: drilled ? ('day' as const) : remembered, ready, choose, drill };
}

/** The calendar for every role (ruling 7): day, week, month or list, with one date shared across the views. */
export function CalendarScreen({ day }: { day?: string | undefined } = {}) {
  const { role } = useActingRole();
  if (role === null) return null;
  return role === 'member' ? <MemberCalendar day={day} /> : <StaffCalendarScreen day={day} />;
}

function StaffCalendarScreen({ day }: { day?: string | undefined }) {
  const { role } = useActingRole();
  const own = useMyCard(pilotBranchId(), role);
  // The own staff id comes from the caller's own card. Wait for it so the first request is for the right provider.
  return (
    <Screen scroll={false}>
      <View testID="staff-calendar" style={styles.fill}>
        {role !== null && !own.isPending ? <StaffLoaded role={role} ownStaffId={own.data?.staff_id ?? null} day={day} /> : null}
      </View>
    </Screen>
  );
}

function StaffLoaded({ role, ownStaffId, day }: { role: ActingRole; ownStaffId: string | null; day?: string | undefined }) {
  const router = useRouter();
  const { t } = useLocale();
  const choice = useProviderChoice(role, ownStaffId);
  const { providerId } = choice;
  const [selected, setSelected] = useSelectedDay(day);
  const shown = useShownView(role);

  const open = (id: string) => router.push(`/(tabs)/appointments/${id}`);
  const openDay = (d: PlainDate) => {
    setSelected(d);
    shown.drill();
  };
  return (
    <>
      <Button
        title={t('members.title')}
        variant="secondary"
        onPress={() => router.push('/(tabs)/appointments/members')}
        testID="members-open"
      />
      <ProviderPicker
        providers={choice.providers}
        providerId={providerId}
        onChange={choice.setProviderId}
        locked={choice.locked}
      />
      <ViewSwitch value={shown.view} onChange={shown.choose} />
      {!shown.ready ? null : shown.view === 'day' ? (
        <StaffDayView
          ownStaffId={ownStaffId}
          providers={choice.providers}
          providerId={providerId}
          selected={selected}
          onSelect={setSelected}
        />
      ) : shown.view === 'week' ? (
        <WeekView selected={selected} onSelect={setSelected} providerId={providerId} viewer="staff" onAppt={open} onDay={openDay} />
      ) : shown.view === 'month' ? (
        <MonthView selected={selected} onSelect={setSelected} providerId={providerId} onDay={openDay} />
      ) : providerId !== null ? (
        <ListPane>
          <AppointmentList view="upcoming" viewer="staff" providerId={providerId} />
        </ListPane>
      ) : null}
    </>
  );
}

function MemberCalendar({ day }: { day?: string | undefined }) {
  const router = useRouter();
  const [selected, setSelected] = useSelectedDay(day);
  const shown = useShownView('member');
  const open = (id: string) => router.push(`/(tabs)/appointments/${id}`);
  const openDay = (d: PlainDate) => {
    setSelected(d);
    shown.drill();
  };
  return (
    <Screen scroll={false}>
      <View testID="member-calendar" style={styles.fill}>
        <MemberTop />
        <ViewSwitch value={shown.view} onChange={shown.choose} />
        {!shown.ready ? null : shown.view === 'day' ? (
          <MemberDayView selected={selected} onSelect={setSelected} onAppt={open} />
        ) : shown.view === 'week' ? (
          <WeekView selected={selected} onSelect={setSelected} providerId={null} viewer="member" onAppt={open} onDay={openDay} />
        ) : shown.view === 'month' ? (
          <MonthView selected={selected} onSelect={setSelected} providerId={null} onDay={openDay} />
        ) : (
          <ListPane>
            <MemberListView />
          </ListPane>
        )}
      </View>
    </Screen>
  );
}

/** A list scrolls on its own: the screen above it holds the switch and the top block in place. */
function ListPane({ children }: { children: ReactNode }) {
  return (
    <ScrollView testID="calendar-list" style={styles.grow} contentContainerStyle={styles.list}>
      {children}
    </ScrollView>
  );
}

/** A member's day: their own appointments for the week, no free time and nothing to book from it. */
function MemberDayView({ selected, onSelect, onAppt }: { selected: PlainDate; onSelect: (d: PlainDate) => void; onAppt: (id: string) => void }) {
  const days = weekOf(selected);
  const range = { ...rangeOf(days[0]!, days[6]!), key: days[0]!.toString() };
  const q = useRangeAppointments(range, null);
  return <DayPane selected={selected} onSelect={onSelect} appts={q.data} error={q.error} party="provider" onAppt={onAppt} />;
}

/** How many appointments the shown period holds, or that it holds none. */
function CountLine({ count, empty }: { count: number; empty: 'calendar.empty.week' | 'calendar.empty.month' }) {
  const { t } = useLocale();
  return (
    <Text variant="muted" testID="view-count">
      {count === 0 ? t(empty) : count === 1 ? t('calendar.countOne') : t('calendar.count', { n: count })}
    </Text>
  );
}

function WeekView({
  selected,
  onSelect,
  providerId,
  viewer,
  onAppt,
  onDay,
}: {
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
  providerId: string | null;
  viewer: 'member' | 'staff';
  onAppt: (id: string) => void;
  onDay: (d: PlainDate) => void;
}) {
  const { t } = useLocale();
  const errorText = useErrorText();
  const dateText = useDateText();
  const today = todayLocal();
  const days = weekOf(selected);
  const q = useRangeAppointments({ ...rangeOf(days[0]!, days[6]!), key: days[0]!.toString() }, providerId);
  return (
    <>
      <PeriodHeader
        testID="view-header"
        title={dateText.week(days)}
        prevLabel={t('appointments.prevWeek')}
        nextLabel={t('appointments.nextWeek')}
        onPrev={() => onSelect(addDays(selected, -7))}
        onNext={() => onSelect(addDays(selected, 7))}
        onToday={days.some((d) => d.equals(today)) ? undefined : () => onSelect(today)}
      />
      {q.isError ? <Banner kind="error" message={errorText(q.error)} testID="calendar-error" /> : null}
      {q.isSuccess ? <CountLine count={q.data.length} empty="calendar.empty.week" /> : null}
      <WeekGrid days={days} appts={q.data ?? []} viewer={viewer} onAppt={onAppt} onDay={onDay} />
    </>
  );
}

function MonthView({
  selected,
  onSelect,
  providerId,
  onDay,
}: {
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
  providerId: string | null;
  onDay: (d: PlainDate) => void;
}) {
  const { t } = useLocale();
  const errorText = useErrorText();
  const dateText = useDateText();
  const today = todayLocal();
  // The month's own days only, at most 31, so the request stays inside the server's cap across a clock change.
  const first = selected.with({ day: 1 });
  const last = first.add({ months: 1 }).subtract({ days: 1 });
  const q = useRangeAppointments({ ...rangeOf(first, last), key: first.toString() }, providerId);
  const here = selected.year === today.year && selected.month === today.month;
  return (
    <>
      <PeriodHeader
        testID="view-header"
        title={dateText.month(selected.year, selected.month)}
        prevLabel={t('calendar.prevMonth')}
        nextLabel={t('calendar.nextMonth')}
        onPrev={() => onSelect(selected.subtract({ months: 1 }))}
        onNext={() => onSelect(selected.add({ months: 1 }))}
        onToday={here ? undefined : () => onSelect(today)}
      />
      {q.isError ? <Banner kind="error" message={errorText(q.error)} testID="calendar-error" /> : null}
      {q.isSuccess ? <CountLine count={q.data.length} empty="calendar.empty.month" /> : null}
      <ScrollView testID="month-scroll" style={styles.grow}>
        <MonthGrid year={selected.year} month={selected.month} appts={q.data ?? []} onDay={onDay} />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: 12 },
  grow: { flex: 1 },
  list: { gap: 16, paddingBottom: 16 },
});
