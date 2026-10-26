import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { useErrorText } from '../auth/errors';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { radius } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { GlassSurface } from '../ui/GlassSurface';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Pressable3D } from '../ui/Pressable3D';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { typesForRole } from './BookingForm';
import { DayTimeline, END_HOUR, PX_PER_HOUR, START_HOUR } from './DayTimeline';
import { layoutDay, type LayoutItem } from './layout';
import { providerDefaultType, ProviderPicker, providerKindFor, useProviderChoice } from './ProviderPicker';
import { apptKeys, useAppointmentTypes } from './queries';
import { startsByDay } from './slots';
import { addDays, rangeOf, todayLocal, weekOf } from './time';
import { WeekStrip } from './WeekStrip';

const STALE = 60_000;
const BOOK = '/(tabs)/appointments/book';

const parseDay = (s: string | undefined): Temporal.PlainDate | null => {
  if (!s) return null;
  try {
    return Temporal.PlainDate.from(s);
  } catch {
    return null;
  }
};

/**
 * The staff day timeline (ruling 4): the provider picker, the week, one day, and a floating "+" to book.
 * `day` (YYYY-MM-DD) selects a day, such as the one just booked.
 */
export function StaffCalendar({ day }: { day?: string | undefined } = {}) {
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const own = useMyCard(branchId, role);
  // The own staff id comes from the caller's own card. Wait for it so the first request is for the right provider.
  return (
    <Screen scroll={false}>
      <View testID="staff-calendar" style={styles.fill}>
        {role !== null && !own.isPending ? <Loaded ownStaffId={own.data?.staff_id ?? null} day={day} /> : null}
      </View>
    </Screen>
  );
}

function Loaded({ ownStaffId, day }: { ownStaffId: string | null; day?: string | undefined }) {
  const router = useRouter();
  const api = useApi();
  const { t } = useLocale();
  const { colors } = useTheme();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const choice = useProviderChoice(role, ownStaffId);
  const { providerId } = choice;
  const types = useAppointmentTypes();
  const provider = choice.providers.find((p) => p.id === providerId);
  const kind = role ? providerKindFor(role, provider, ownStaffId) : 'trainer';
  const type = types.data ? providerDefaultType(types.data, kind) : undefined;

  const [selected, setSelected] = useState(() => parseDay(day) ?? todayLocal());
  useEffect(() => {
    const d = parseDay(day);
    if (d) setSelected(d);
  }, [day]);
  const days = weekOf(selected);
  const dateText = useDateText();
  const today = todayLocal();
  const weekStart = days[0]!;
  const { from, to } = rangeOf(weekStart, days[6]!);

  const calendar = useQuery({
    queryKey: apptKeys.calendar(branchId, role, providerId, weekStart.toString()),
    enabled: role !== null && providerId !== null,
    queryFn: () => api.calendar(branchId, role!, { from, to, provider_staff_id: providerId! }),
    staleTime: STALE,
  });
  const availability = useQuery({
    queryKey: apptKeys.availability(branchId, role, providerId ?? '', type?.id ?? '', null, from, null),
    enabled: role !== null && providerId !== null && type !== undefined,
    queryFn: () =>
      api.availability(branchId, role!, {
        provider_staff_id: providerId!,
        appointment_type_id: type!.id,
        from,
        to,
      }),
    staleTime: STALE,
  });

  const layout = useMemo(
    () =>
      layoutDay(selected, calendar.data ?? [], availability.data?.free_windows ?? [], {
        startHour: START_HOUR,
        endHour: END_HOUR,
        pxPerHour: PX_PER_HOUR,
      }),
    [selected, calendar.data, availability.data],
  );

  const openFree = (startsAt: string, item: LayoutItem) => {
    if (!providerId || !type) return;
    // The first :00/:30 start inside this block that the type's length fits; none when it is too short.
    const starts = availability.data
      ? (startsByDay(availability.data.free_windows, type.default_duration_minutes, Temporal.Now.instant()).get(
          selected.toString(),
        ) ?? [])
      : [];
    const first = starts.find(
      (s) =>
        Temporal.Instant.compare(Temporal.Instant.from(s.startsAt), Temporal.Instant.from(startsAt)) >= 0 &&
        Temporal.Instant.compare(Temporal.Instant.from(s.startsAt), Temporal.Instant.from(item.endsAt)) < 0,
    );
    router.push({
      pathname: BOOK,
      params: { providerId, typeId: type.id, ...(first ? { startsAt: first.startsAt } : {}) },
    });
  };

  // Only when the acting role books this provider's kind: a consultant books trainer sessions, never their own
  // meetings (D103), so their own calendar shows free time without a way to book it.
  const canBook = role !== null && types.data !== undefined && typesForRole(types.data, role).some((x) => x.kind === (kind === 'trainer' ? 'trainer_session' : 'consultant_meeting'));

  const openNew = () => {
    if (!providerId) return;
    router.push({ pathname: BOOK, params: { providerId, ...(type ? { typeId: type.id } : {}) } });
  };

  const error = calendar.error ?? availability.error ?? null;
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
      <PeriodHeader
        testID="week-header"
        title={dateText.week(days)}
        prevLabel={t('appointments.prevWeek')}
        nextLabel={t('appointments.nextWeek')}
        onPrev={() => setSelected(addDays(selected, -7))}
        onNext={() => setSelected(addDays(selected, 7))}
        onToday={days.some((d) => d.equals(today)) ? undefined : () => setSelected(today)}
      />
      <WeekStrip days={days} selected={selected} onSelect={setSelected} />
      {error ? <Banner kind="error" message={errorText(error)} testID="calendar-error" /> : null}
      {layout.hiddenBefore > 0 ? (
        <Text variant="muted" testID="hidden-before">
          {t('appointments.hiddenBefore', { n: layout.hiddenBefore })}
        </Text>
      ) : null}
      <DayTimeline
        day={selected}
        items={layout.items}
        onAppt={(id) => router.push(`/(tabs)/appointments/${id}`)}
        onFree={canBook ? openFree : undefined}
      />
      {layout.hiddenAfter > 0 ? (
        <Text variant="muted" testID="hidden-after">
          {t('appointments.hiddenAfter', { n: layout.hiddenAfter })}
        </Text>
      ) : null}
      {providerId && canBook ? (
        <GlassSurface style={styles.fab}>
          <Pressable3D
            testID="add-booking"
            accessibilityRole="button"
            accessibilityLabel={t('appointments.addBooking')}
            onPress={openNew}
            style={styles.fabPress}
          >
            <Text style={[styles.plus, { color: colors.text }]} accessibilityElementsHidden importantForAccessibility="no">
              +
            </Text>
          </Pressable3D>
        </GlassSurface>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: 12 },
  fab: {
    position: 'absolute',
    end: 4,
    bottom: 4,
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fabPress: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  plus: { fontSize: 28, lineHeight: 32, fontWeight: '600' },
});
