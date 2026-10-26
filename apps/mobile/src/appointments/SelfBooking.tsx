import type { Appointment, BookBody } from '@omni/api-contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useWhenLines } from '../appointments/useWhen';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Screen } from '../ui/Screen';
import { Segmented } from '../ui/Segmented';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { apptKeys, invalidateBooking, useAppointmentTypes, useOwnMember, useProviders } from './queries';
import { startsByDay } from './slots';
import { TimeChips } from './TimeChips';
import { addDays, formatDayHeader, formatTime, localDate, rangeOf, todayLocal, weekOf } from './time';
import { useSubmit } from './useSubmit';
import { WeekStrip } from './WeekStrip';

// The slot was taken, or is no longer offered (Review Focus 3): refetch and clear only the chosen time.
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
const DAYS_AHEAD = 13; // today plus 13 = 14 local days (ruling 3)

/** Member self-booking with the assigned trainer (ruling 3): pick a type if there are several, a day, a time, confirm. */
export function SelfBooking() {
  const router = useRouter();
  const api = useApi();
  const qc = useQueryClient();
  const { t, lang } = useLocale();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const providers = useProviders();
  const types = useAppointmentTypes();
  const trainer = providers.data?.[0] ?? null;
  // A member linked to a couple is also offered the couples types (ruling 9); an unlinked one never is.
  const own = useOwnMember();
  const linked = own.data?.couple_id != null;
  const ownReady = !own.isPending;
  const typeList = useMemo(
    () =>
      ownReady
        ? (types.data ?? []).filter(
            (x) => x.enabled && (x.kind === 'trainer_session' || (linked && x.kind === 'couples_session')),
          )
        : [],
    [types.data, linked, ownReady],
  );
  const [typeId, setTypeId] = useState<string | null>(null);
  const type = typeList.length === 1 ? typeList[0]! : (typeList.find((x) => x.id === typeId) ?? null);

  const today = useMemo(() => todayLocal(), []);
  const last = addDays(today, DAYS_AHEAD);
  const { from, to } = rangeOf(today, last);
  const [selected, setSelected] = useState<Temporal.PlainDate | null>(null);
  const [shown, setShown] = useState<Temporal.PlainDate>(today);
  const [time, setTime] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const dateText = useDateText();
  // The week opened on the first one with a time (ruling 4), found inside the 14 days already fetched.
  const [jumped, setJumped] = useState(false);

  const availability = useQuery({
    queryKey: apptKeys.availability(branchId, role, trainer?.id ?? '', type?.id ?? '', null, from, null),
    enabled: role !== null && trainer !== null && type !== null,
    queryFn: () =>
      api.availability(branchId, role!, {
        provider_staff_id: trainer!.id,
        appointment_type_id: type!.id,
        from,
        to,
      }),
    staleTime: 0,
  });
  const refetch = availability.refetch;
  const bookable = availability.data?.eligibility.bookable ?? true;
  const reasons = availability.data?.eligibility.reason_codes ?? [];

  const byDay = useMemo(
    () =>
      availability.data && type && bookable
        ? startsByDay(availability.data.free_windows, type.default_duration_minutes, Temporal.Now.instant())
        : new Map(),
    [availability.data, type, bookable],
  );

  // Open on the first day that has a time.
  useEffect(() => {
    if (selected || byDay.size === 0) return;
    const first = [...byDay.keys()].sort()[0]!;
    const d = Temporal.PlainDate.from(first);
    if (!weekOf(shown).some((x) => x.equals(d))) setJumped(true);
    setSelected(d);
    setShown(d);
  }, [byDay, selected, shown]);

  const days = weekOf(shown);
  const marks = new Map<string, 'has' | 'none'>(
    days.map((d) => [d.toString(), byDay.has(d.toString()) ? 'has' : 'none']),
  );
  const starts = selected ? (byDay.get(selected.toString()) ?? []) : [];
  const prevShown = addDays(shown, -7);
  const nextShown = addDays(shown, 7);

  const { submit, pending, error, reset } = useSubmit<BookBody, Appointment>(async (body, m) => {
    try {
      return await api.book(branchId, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && SLOT_GONE.has(e.code)) {
        setTime(null);
        setSheet(false);
        await refetch().catch(() => undefined);
      }
      throw e;
    }
  });

  const confirm = async () => {
    if (!trainer || !type || !time || !role) return;
    const done = await submit({ provider_staff_id: trainer.id, appointment_type_id: type.id, starts_at: time });
    if (!done) return;
    await invalidateBooking(qc);
    router.back();
    success(t('feedback.booked'), whenLines(done, { provider: true }));
  };

  const summary =
    trainer && type && time
      ? t('appointments.bookSummary', {
          type: lang === 'he' ? type.name_he : (type.name_en ?? type.name_he),
          trainer: trainer.display_name,
          day: formatDayHeader(localDate(time), lang),
          time: `⁦${formatTime(time)}⁩`,
        })
      : '';
  const banner = error ? <Banner kind="error" message={errorText(error)} testID="book-error" /> : null;

  let body;
  if (providers.isSuccess && !trainer) {
    body = <Text>{t('appointments.trainerMissing')}</Text>;
  } else if (types.isSuccess && ownReady && typeList.length > 1 && !type) {
    body = (
      <View testID="type-step" style={styles.gap}>
        <Text>{t('appointments.chooseType')}</Text>
        <Segmented
          value={typeId ?? ''}
          onChange={setTypeId}
          options={typeList.map((x) => ({ value: x.id, label: lang === 'he' ? x.name_he : (x.name_en ?? x.name_he) }))}
          testID="type"
        />
      </View>
    );
  } else if (type && availability.data) {
    body = !bookable ? (
      <Banner kind="info" message={errorText(reasons[0] ?? 'NO_CREDIT')} testID="book-ineligible" />
    ) : byDay.size === 0 ? (
      <Text>{t('appointments.noTimesAny')}</Text>
    ) : (
      <View style={styles.gap}>
        <Text>{t('appointments.chooseDay')}</Text>
        <PeriodHeader
          testID="week-header"
          title={dateText.week(days)}
          prevLabel={t('appointments.prevWeek')}
          nextLabel={t('appointments.nextWeek')}
          onPrev={
            weekOf(prevShown)[6]!.since(today).days >= 0
              ? () => {
                  setJumped(false);
                  setShown(prevShown);
                }
              : undefined
          }
          onNext={
            weekOf(nextShown)[0]!.since(last).days <= 0
              ? () => {
                  setJumped(false);
                  setShown(nextShown);
                }
              : undefined
          }
        />
        {jumped ? <Banner kind="info" message={t('booking.jumped')} testID="week-jumped" /> : null}
        <WeekStrip
          days={days}
          selected={selected ?? days[0]!}
          onSelect={(d) => {
            setJumped(false);
            setSelected(d);
            setTime(null);
          }}
          marks={marks}
        />
        {selected ? (
          <>
            <Text>{t('appointments.chooseTime')}</Text>
            <TimeChips starts={starts} selected={time ?? undefined} onSelect={setTime} showDraft={false} />
          </>
        ) : null}
        {time ? <Button title={t('appointments.bookTitle')} onPress={() => setSheet(true)} testID="book-open" /> : null}
      </View>
    );
  } else if (availability.isError) {
    body = <Banner kind="error" message={errorText(availability.error)} />;
  } else {
    body = null;
  }

  return (
    <Screen>
      {!sheet ? banner : null}
      {own.data?.credit ? <Text>{t('appointments.workoutsLeft', { n: own.data.credit.available })}</Text> : null}
      {linked && own.data?.couples_credit ? (
        <Text>{t('member.couplesLeft', { n: own.data.couples_credit.available })}</Text>
      ) : null}
      {body}
      <Sheet
        visible={sheet}
        onClose={() => {
          reset();
          setSheet(false);
        }}
        title={t('appointments.bookTitle')}
        testID="book-sheet"
      >
        {banner}
        <Text>{summary}</Text>
        <Button title={t('appointments.bookConfirm')} onPress={() => void confirm()} loading={pending} testID="book-confirm" />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: 12 } });
