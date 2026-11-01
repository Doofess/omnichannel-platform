import type { Appointment, FreeWindow, MoveBody, OverlapConflict } from '@omni/api-contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useWhenLines } from '../appointments/useWhen';
import { invalidateMembers, useTrainers } from '../members/queries';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Screen } from '../ui/Screen';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { OverlapSheet } from './OverlapSheet';
import { apptKeys, keepOtherWeek, useAppointment } from './queries';
import { startsByDay, type DaySlot } from './slots';
import { TimeChips } from './TimeChips';
import { addDays, formatTime, localDate, rangeOf, todayLocal, weekOf, type PlainDate } from './time';
import { useFirstFreeWeek } from './useFirstFreeWeek';
import { useSubmit } from './useSubmit';
import { WeekStrip } from './WeekStrip';

// The slot was taken, or is no longer offered (plan 19 Review Focus 3): refetch and clear only the chosen time.
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';

type Step = 'none' | 'confirm' | 'overlap';

/** The hand-off screen: loads the appointment, then shows the form. */
export function HandoffScreen({ id }: { id: string }) {
  const errorText = useErrorText();
  const query = useAppointment(id);
  return (
    <Screen>
      {query.data ? <HandoffForm appt={query.data} /> : null}
      {!query.data && query.isError ? <Banner kind="error" message={errorText(query.error)} /> : null}
    </Screen>
  );
}

// The server requires published time for a hand-off; the week and the first-free-week probe both keep only this.
const isPublished = (w: FreeWindow) => w.state === 'published_locked';

/**
 * Hand a workout session to another trainer (D136, ruling 10): an enabled trainer other than the current provider, then
 * a day and time from that trainer's availability for the appointment's duration, with no member_id (the session keeps
 * its credit). Only `published_locked` windows are offered, because the server requires published time for a hand-off;
 * if it still refuses, the chosen time clears and availability refetches. The reason is required, and the confirm sheet
 * names the new trainer and says both trainers are notified.
 */
export function HandoffForm({ appt }: { appt: Appointment }) {
  const router = useRouter();
  const api = useApi();
  const qc = useQueryClient();
  const { t, lang } = useLocale();
  const dates = useDateText();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const typeId = appt.type.id;
  const duration = appt.duration_minutes;
  const trainers = useTrainers().trainers.filter((p) => p.id !== appt.provider.staff_id);

  const [target, setTarget] = useState<string | null>(null);
  const targetName = trainers.find((p) => p.id === target)?.display_name ?? '';

  // ---- day and time
  const today = useMemo(() => todayLocal(), []);
  const [selected, setSelected] = useState<PlainDate | null>(null);
  const [shown, setShown] = useState<PlainDate>(today);
  const [time, setTime] = useState<string | null>(null);
  const days = weekOf(shown);
  const { from, to } = rangeOf(days[0]!, days[6]!);

  const weekKey = apptKeys.availability(branchId, role, target ?? '', typeId, null, from, duration);
  const availability = useQuery({
    queryKey: weekKey,
    placeholderData: keepOtherWeek(weekKey),
    enabled: role !== null && target !== null,
    queryFn: () =>
      api.availability(branchId, role!, {
        provider_staff_id: target!,
        appointment_type_id: typeId,
        from,
        to,
        duration_minutes: duration,
      }),
    staleTime: 0,
  });
  const refetchAvailability = availability.refetch;
  // A previous week's answer keeps the header and strip on screen while the next one loads; it is not this week's times.
  const weekData = availability.isPlaceholderData ? undefined : availability.data;

  const byDay = useMemo(
    () =>
      weekData
        ? startsByDay(
            weekData.free_windows.filter(isPublished),
            duration,
            Temporal.Now.instant(),
          )
        : new Map<string, DaySlot[]>(),
    [weekData, duration],
  );

  // Open on the first day that has a time.
  useEffect(() => {
    if (selected || byDay.size === 0) return;
    const d = Temporal.PlainDate.from([...byDay.keys()].sort()[0]!);
    setSelected(d);
    setShown(d);
  }, [byDay, selected]);

  const starts = selected ? (byDay.get(selected.toString()) ?? []) : [];
  // A time that is not offered (any more) is not selected.
  const chosen = time !== null && starts.some((s) => s.startsAt === time) ? time : null;
  const marks = new Map<string, 'has' | 'none'>(days.map((d) => [d.toString(), byDay.has(d.toString()) ? 'has' : 'none']));
  const goWeek = (day: PlainDate) => {
    setShown(day);
    setSelected(null);
    setTime(null);
  };
  const pickTrainer = (staffId: string) => {
    setTarget(staffId);
    setSelected(null);
    setTime(null);
  };
  const prevShown = addDays(shown, -7);
  const nextShown = addDays(shown, 7);
  const dateText = useDateText();
  // The first free week (ruling 4): the new trainer's published time only, as the week shows it.
  const firstFree = useFirstFreeWeek({
    enabled: role !== null && target !== null,
    params: target ? { provider_staff_id: target, appointment_type_id: typeId, duration_minutes: duration } : null,
    durationMinutes: duration,
    armKey: `${target ?? ''}|${typeId}|`,
    shownWeekStart: days[0]!,
    onJump: goWeek,
    filter: isPublished,
  });

  // ---- reason and submit
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  // A tap with something missing explains it instead of the button being grey; the lines clear as it is filled in.
  const [attempted, setAttempted] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [view, setView] = useState<Step>('none');
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string; key: string } | null>(null);

  const base: MoveBody | null =
    target && chosen && trimmed
      ? { provider_staff_id: target, starts_at: chosen, expected_version: appt.version, confirmed: true, reason: trimmed }
      : null;
  const baseKey = JSON.stringify(base);

  const { submit, pending, error, reset } = useSubmit<MoveBody, Appointment>(async (body, m) => {
    try {
      return await api.moveAppointment(branchId, appt.id, body, role!, m);
    } catch (e) {
      if (isApiProblem(e)) {
        if (e.code === 'VERSION_CONFLICT') {
          await qc
            .fetchQuery({
              queryKey: apptKeys.one(branchId, appt.id, role),
              queryFn: () => api.appointment(branchId, appt.id, role!),
              staleTime: 0,
            })
            .catch(() => undefined);
        } else if (SLOT_GONE.has(e.code)) {
          setTime(null);
          setView('none');
          setOverlap(null);
          await refetchAvailability().catch(() => undefined);
        } else if (e.code === OVERLAP && e.overlapConfirmation) {
          setOverlap({ conflicts: e.conflicts, token: e.overlapConfirmation, key: JSON.stringify(body) });
          setView('overlap');
        }
      }
      throw e;
    }
  });

  const run = async (token?: string) => {
    if (!base || !role) return;
    const done = await submit(token ? { ...base, overlap_confirmation: token } : base);
    if (!done) return;
    await invalidateMembers(qc);
    router.back();
    success(t('feedback.handedOff', { name: targetName }), whenLines(done, { providerName: targetName }));
  };

  const closeAll = () => {
    reset();
    setView('none');
    setOverlap(null);
  };

  const shownError = error && !(isApiProblem(error) && error.code === OVERLAP) ? error : null;
  const banner = shownError ? <Banner kind="error" message={errorText(shownError)} testID="handoff-error" /> : null;
  const typeName = lang === 'en' ? (appt.type.name_en ?? appt.type.name_he) : appt.type.name_he;
  const summary = chosen
    ? t('handoff.summary', {
        type: typeName,
        name: appt.member.display_name ?? '',
        trainer: targetName,
        day: dates.day(localDate(chosen)),
        time: `⁦${formatTime(chosen)}⁩`,
      })
    : '';

  return (
    <View style={styles.gap}>
      {view === 'none' ? banner : null}
      <Text>{t('handoff.choose')}</Text>
      <View style={styles.wrap}>
        {trainers.map((p) => (
          <Chip
            key={p.id}
            testID={`trainer-${p.id}`}
            label={p.display_name}
            selected={p.id === target}
            onPress={() => pickTrainer(p.id)}
          />
        ))}
      </View>
      {attempted && !target ? <Text variant="danger" testID="handoff-trainer-required">{t('reassign.pickRequired')}</Text> : null}
      {trainers.length === 0 ? <Text variant="muted">{t('handoff.none')}</Text> : null}
      {availability.isError ? <Banner kind="error" message={errorText(availability.error)} /> : null}
      {target && availability.data ? (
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
                    firstFree.disarm();
                    goWeek(prevShown);
                  }
                : undefined
            }
            onNext={() => {
              firstFree.disarm();
              goWeek(nextShown);
            }}
          />
          {firstFree.jumped ? <Banner kind="info" message={t('booking.jumped')} testID="week-jumped" /> : null}
          {firstFree.noneSoon ? <Banner kind="info" message={t('booking.noneSoon')} testID="week-none-soon" /> : null}
          <WeekStrip
            days={days}
            selected={selected ?? days[0]!}
            onSelect={(d) => {
              firstFree.disarm();
              setSelected(d);
              setTime(null);
            }}
            marks={marks}
          />
          {selected ? (
            starts.length > 0 ? (
              <>
                <Text>{t('appointments.chooseTime')}</Text>
                <TimeChips starts={starts} selected={chosen ?? undefined} onSelect={setTime} showDraft={false} />
              </>
            ) : (
              <Text variant="muted">{t('appointments.noTimes')}</Text>
            )
          ) : byDay.size === 0 && weekData ? (
            <Text variant="muted">{t('appointments.noTimes')}</Text>
          ) : null}
        </View>
      ) : null}
      {attempted && target && !chosen ? (
        <Text variant="danger" testID="handoff-time-required">{t('appointments.timeRequired')}</Text>
      ) : null}
      <TextField
        label={t('appointments.reason')}
        value={reason}
        onChangeText={setReason}
        error={attempted && !trimmed ? t('common.reasonRequired') : undefined}
        inputRef={reasonRef}
        maxLength={500}
        multiline
        testID="handoff-reason"
      />
      <Button
        title={t('handoff.action')}
        onPress={() => {
          if (!base) {
            setAttempted(true);
            if (target && chosen && !trimmed) reasonRef.current?.focus();
            return;
          }
          setView('confirm');
        }}
        testID="handoff-open"
      />

      <Sheet visible={view === 'confirm'} onClose={closeAll} title={t('handoff.action')} testID="handoff-sheet">
        {banner}
        <Text testID="handoff-summary">{summary}</Text>
        <Text variant="muted">{t('handoff.notify')}</Text>
        <Button title={t('handoff.confirm')} onPress={() => void run()} loading={pending} testID="handoff-confirm" />
      </Sheet>
      {view === 'overlap' && overlap ? (
        <OverlapSheet
          conflicts={overlap.conflicts}
          pending={pending}
          banner={banner}
          onClose={closeAll}
          onConfirm={() => void run(overlap.key === baseKey ? overlap.token : undefined)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
