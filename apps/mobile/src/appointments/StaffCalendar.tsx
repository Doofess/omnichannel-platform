import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import type { Provider } from '@omni/api-contract';
import { StyleSheet } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { DayPane } from '../calendar/DayPane';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { radius } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { GlassSurface } from '../ui/GlassSurface';
import { Pressable3D } from '../ui/Pressable3D';
import { Text } from '../ui/Text';
import { typesForRole } from './BookingForm';
import type { LayoutItem } from './layout';
import { providerDefaultType, providerKindFor } from './ProviderPicker';
import { apptKeys, useAppointmentTypes } from './queries';
import { startsByDay } from './slots';
import { rangeOf, weekOf, type PlainDate } from './time';

const STALE = 60_000;
const BOOK = '/(tabs)/appointments/book';

/**
 * The staff Day view (ruling 4): the week and one day of the chosen provider with its free time, tap-to-book, and a
 * floating "+" to book. The provider choice, the date and the view switch live in the calendar screen above it.
 */
export function StaffDayView({
  ownStaffId,
  providers,
  providerId,
  selected,
  onSelect,
}: {
  ownStaffId: string | null;
  providers: readonly Provider[];
  providerId: string | null;
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
}) {
  const router = useRouter();
  const api = useApi();
  const { t } = useLocale();
  const { colors } = useTheme();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const types = useAppointmentTypes();
  const provider = providers.find((p) => p.id === providerId);
  const kind = role ? providerKindFor(role, provider, ownStaffId) : 'trainer';
  const type = types.data ? providerDefaultType(types.data, kind) : undefined;

  const days = weekOf(selected);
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

  return (
    <>
      <DayPane
        selected={selected}
        onSelect={onSelect}
        appts={calendar.data}
        free={availability.data?.free_windows}
        error={calendar.error ?? availability.error ?? null}
        party="member"
        onAppt={(id) => router.push(`/(tabs)/appointments/${id}`)}
        onFree={canBook ? openFree : undefined}
      />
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
            <Text style={[styles.fabLabel, { color: colors.text }]} accessibilityElementsHidden importantForAccessibility="no">
              {t('appointments.addBooking')}
            </Text>
          </Pressable3D>
        </GlassSurface>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    end: 4,
    bottom: 4,
    height: 56,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fabPress: { minWidth: 56, height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  plus: { fontSize: 28, lineHeight: 32, fontWeight: '600' },
  fabLabel: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
});
