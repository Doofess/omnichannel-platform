import type {
  ChangeSeriesBody,
  CreateSeriesBody,
  SeriesWriteResult,
  StandingSeries,
  StopSeriesBody,
} from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useAppointmentTypes } from '../appointments/queries';
import { useSubmit } from '../appointments/useSubmit';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { Screen } from '../ui/Screen';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { invalidateMembers, memberKeys, useMember, useStandingAccess, useStandingSeries } from './queries';
import { clampMinutes, gridTimes, MAX_MINUTES, MIN_MINUTES, STEP_MINUTES } from './slots';
import { useSkipText } from './skipText';

const MAX_SLOTS = 14;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const TIMES = gridTimes();

type Row = { weekday: number | null; time: string | null; minutes: number | null };
type Booked = 'keep' | 'cancel';

/** A round − or + button; the label is for screen readers. */
export function Step({ symbol, label, onPress, disabled, testID }: { symbol: string; label: string; onPress: () => void; disabled: boolean; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, { borderColor: colors.border, backgroundColor: colors.surface }, disabled && styles.dim]}
    >
      <Text style={styles.stepSymbol}>{symbol}</Text>
    </Pressable>
  );
}

/** One large radio row: a bold title, then a line saying what it does. Checked rows get a border and a filled circle. */
function ChoiceRow({
  title,
  explain,
  checked,
  onPress,
  testID,
}: {
  title: string;
  explain: string;
  checked: boolean;
  onPress: () => void;
  testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={[
        styles.choice,
        { backgroundColor: colors.surface, borderColor: checked ? colors.text : colors.border, borderWidth: checked ? 2 : 1 },
      ]}
    >
      <View style={[styles.radio, { borderColor: colors.text }]}>
        {checked ? <View style={[styles.radioDot, { backgroundColor: colors.text }]} /> : null}
      </View>
      <View style={styles.grow}>
        <Text style={styles.bold}>{title}</Text>
        <Text variant="muted">{explain}</Text>
      </View>
    </Pressable>
  );
}

function BookedChoice({ value, onChange, testID }: { value: Booked; onChange: (v: Booked) => void; testID: string }) {
  const { t } = useLocale();
  return (
    <View style={styles.gap} accessibilityRole="radiogroup">
      <Text>{t('standing.bookedFuture')}</Text>
      <ChoiceRow
        testID={`${testID}-keep`}
        title={t('standing.keep')}
        explain={t('standing.keepExplain')}
        checked={value === 'keep'}
        onPress={() => onChange('keep')}
      />
      <ChoiceRow
        testID={`${testID}-cancel`}
        title={t('standing.cancelBooked')}
        explain={t('standing.cancelExplain')}
        checked={value === 'cancel'}
        onPress={() => onChange('cancel')}
      />
    </View>
  );
}

/**
 * Add or edit a member's standing weekly times (ruling 7, D188-D191): the type, then 1-14 slots on the 30-minute
 * grid. A manager must give a reason. An edit asks what happens to sessions already booked (default keep). After the
 * write the server's answer is listed: how many were booked and which dates were skipped, with the reason.
 */
export function SeriesForm({ memberId, seriesId }: { memberId: string; seriesId?: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const { t, tAbout, lang } = useLocale();
  const errorText = useErrorText();
  const skipText = useSkipText();
  const { long } = useDateText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const member = useMember(memberId).data;
  const { allowed, profileId } = useStandingAccess(member);
  const list = useStandingSeries(profileId, allowed);
  const types = useAppointmentTypes().data ?? [];
  const existing: StandingSeries | undefined = seriesId ? list.data?.find((s) => s.id === seriesId) : undefined;

  const offered = types.filter(
    (x) => x.enabled && (x.kind === 'trainer_session' || (x.kind === 'couples_session' && !!member?.couple_id)),
  );
  const [typeId, setTypeId] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([{ weekday: null, time: null, minutes: null }]);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [booked, setBooked] = useState<Booked>('keep');
  const [rowsError, setRowsError] = useState(false);
  const [result, setResult] = useState<SeriesWriteResult | null>(null);

  const seeded = useRef(false);
  useEffect(() => {
    if (!existing || seeded.current) return;
    seeded.current = true;
    setRows(existing.slots.map((s) => ({ weekday: s.weekday, time: s.local_time, minutes: s.duration_minutes })));
  }, [existing]);

  const chosenTypeId = existing?.appointment_type_id ?? typeId ?? offered[0]?.id ?? null;
  const chosenType = types.find((x) => x.id === chosenTypeId);
  const typeName = chosenType ? (lang === 'he' ? chosenType.name_he : (chosenType.name_en ?? chosenType.name_he)) : '';
  const defaultMinutes = clampMinutes(chosenType?.default_duration_minutes ?? 60);
  const minutesOf = (r: Row) => r.minutes ?? defaultMinutes;

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));

  const { submit, pending, error } = useSubmit<CreateSeriesBody | ChangeSeriesBody, SeriesWriteResult>(async (body, m) => {
    try {
      if (existing) return await api.changeSeries(branchId, profileId!, existing.id, body as ChangeSeriesBody, role!, m);
      return await api.createSeries(branchId, profileId!, body as CreateSeriesBody, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        await qc
          .fetchQuery({
            queryKey: memberKeys.series(branchId, profileId!, role),
            queryFn: () => api.standingSeries(branchId, profileId!, role!),
            staleTime: 0,
          })
          .catch(() => undefined);
      }
      throw e;
    }
  });

  if (!member) return <Screen>{null}</Screen>;
  if (!allowed) return <Screen><Banner kind="error" message={tAbout(member.form_of_address, 'standing.noAccess')} testID="series-noaccess" /></Screen>;
  // Editing starts from the stored slots; a blank slot shown earlier would be overwritten when they arrive.
  if (seriesId && list.isPending) return <Screen><Text variant="muted">{t('common.loading')}</Text></Screen>;

  const trimmed = reason.trim();
  const complete = rows.length >= 1 && rows.every((r) => r.weekday !== null && r.time !== null);
  const ready = !!chosenTypeId && !!profileId && (!seriesId || !!existing);

  const save = async () => {
    if (!ready || !role || !chosenTypeId) return;
    if (!complete) {
      setRowsError(true);
      return;
    }
    if (role === 'manager' && !trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    const slots = rows.map((r) => ({ weekday: r.weekday!, local_time: r.time!, duration_minutes: minutesOf(r) }));
    const body: CreateSeriesBody | ChangeSeriesBody = existing
      ? { expected_version: existing.version, slots, booked_future: booked, ...(trimmed ? { reason: trimmed } : {}) }
      : { member_id: member.id, appointment_type_id: chosenTypeId, slots, ...(trimmed ? { reason: trimmed } : {}) };
    const done = await submit(body);
    if (!done) return;
    await invalidateMembers(qc);
    setResult(done);
  };

  if (result) {
    const bookedCount = (result.occurrences ?? []).filter((o) => o.outcome === 'booked').length;
    const skipped = (result.occurrences ?? []).filter((o) => o.outcome === 'skipped');
    return (
      <Screen>
        <View testID="series-summary" style={styles.gap}>
          <Text variant="title">{t('standing.summary')}</Text>
          <Text>{bookedCount === 1 ? t('standing.summaryBookedOne') : t('standing.summaryBooked', { n: bookedCount })}</Text>
          {result.cancelled?.length ? (
            <Text>{result.cancelled.length === 1 ? t('standing.summaryCancelledOne') : t('standing.summaryCancelled', { n: result.cancelled.length })}</Text>
          ) : null}
          {skipped.map((o) => (
            <Text key={`${o.local_date}-${o.local_time}`} variant="muted">
              {t('standing.skipped', { date: long(o.local_date), reason: skipText(o.reason, member.form_of_address) })}
            </Text>
          ))}
          <Button title={t('standing.done')} onPress={() => router.back()} testID="series-done" />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <Text variant="title">{member.display_name}</Text>
      {error ? <Banner kind="error" message={errorText(error)} testID="series-error" /> : null}

      <View style={styles.gap}>
        <Text>{t('standing.type')}</Text>
        {existing ? (
          <Text testID="series-type-fixed">{typeName}</Text>
        ) : (
          <View style={styles.wrap}>
            {offered.map((x) => (
              <Chip
                key={x.id}
                testID={`series-type-${x.id}`}
                label={lang === 'he' ? x.name_he : (x.name_en ?? x.name_he)}
                selected={x.id === chosenTypeId}
                onPress={() => setTypeId(x.id)}
              />
            ))}
          </View>
        )}
      </View>

      <Text>{t('standing.slots')}</Text>
      {rows.map((r, i) => (
        <View key={i} testID={`slot-${i}`} style={[styles.slot, styles.gap]}>
          <Text variant="muted">{t('standing.slotTitle', { n: i + 1 })}</Text>
          <View style={styles.wrap}>
            {WEEKDAYS.map((d) => (
              <Chip
                key={d}
                testID={`slot-${i}-day-${d}`}
                label={t(`appointments.weekdayShort.${d}` as StringKey)}
                selected={r.weekday === d}
                onPress={() => patch(i, { weekday: d })}
              />
            ))}
          </View>
          <View style={styles.wrap}>
            {TIMES.map((x) => (
              <Chip key={x} testID={`slot-${i}-time-${x}`} label={x} selected={r.time === x} onPress={() => patch(i, { time: x })} />
            ))}
          </View>
          <View style={styles.minutes}>
            <Step
              symbol="−"
              label={t('standing.minutesLess')}
              testID={`slot-${i}-minus`}
              disabled={minutesOf(r) <= MIN_MINUTES}
              onPress={() => patch(i, { minutes: clampMinutes(minutesOf(r) - STEP_MINUTES) })}
            />
            <Text accessibilityLabel={t('standing.minutes')}>{t('standing.slotMinutes', { n: minutesOf(r) })}</Text>
            <Step
              symbol="+"
              label={t('standing.minutesMore')}
              testID={`slot-${i}-plus`}
              disabled={minutesOf(r) >= MAX_MINUTES}
              onPress={() => patch(i, { minutes: clampMinutes(minutesOf(r) + STEP_MINUTES) })}
            />
          </View>
          {rows.length > 1 ? (
            <Button
              title={t('standing.removeSlot')}
              variant="secondary"
              onPress={() => setRows((rs) => rs.filter((_, k) => k !== i))}
              testID={`slot-${i}-remove`}
            />
          ) : null}
        </View>
      ))}
      {rowsError && !complete ? (
        <Text variant="danger" testID="series-rows-error">
          {t('standing.rowsIncomplete')}
        </Text>
      ) : null}
      <Button
        title={t('standing.addSlot')}
        variant="secondary"
        disabled={rows.length >= MAX_SLOTS}
        onPress={() => setRows((rs) => [...rs, { weekday: null, time: null, minutes: null }])}
        testID="slot-add"
      />

      {existing ? <BookedChoice value={booked} onChange={setBooked} testID="series-booked" /> : null}
      <TextField
        label={t('appointments.reason')}
        value={reason}
        onChangeText={(v) => {
          setReason(v);
          if (v.trim()) setReasonError(false);
        }}
        error={reasonError ? t('common.reasonRequired') : undefined}
        inputRef={reasonRef}
        maxLength={500}
        multiline
        testID="series-reason"
      />
      {role === 'manager' ? <Text variant="muted">{t('standing.managerReason')}</Text> : null}
      <Button title={t('standing.save')} onPress={() => void save()} disabled={!ready} loading={pending} testID="series-save" />
    </Screen>
  );
}

/**
 * Stop a series (D188, D191): booked future sessions stay unless "לבטל" is chosen; a manager gives a reason. After the
 * write the sheet says how many were cancelled.
 */
export function StopSeriesSheet({
  series,
  profileId,
  visible,
  onClose,
}: {
  series: StandingSeries;
  profileId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { t } = useLocale();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const [booked, setBooked] = useState<Booked>('keep');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [result, setResult] = useState<SeriesWriteResult | null>(null);

  const { submit, pending, error, reset } = useSubmit<StopSeriesBody, SeriesWriteResult>(async (body, m) => {
    try {
      return await api.stopSeries(branchId, profileId, series.id, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        await qc
          .fetchQuery({
            queryKey: memberKeys.series(branchId, profileId, role),
            queryFn: () => api.standingSeries(branchId, profileId, role!),
            staleTime: 0,
          })
          .catch(() => undefined);
      }
      throw e;
    }
  });

  const trimmed = reason.trim();
  const ready = role !== null;
  const confirm = async () => {
    if (!ready) return;
    if (role === 'manager' && !trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    const done = await submit({
      expected_version: series.version,
      booked_future: booked,
      ...(trimmed ? { reason: trimmed } : {}),
    });
    if (!done) return;
    setResult(done);
    await invalidateMembers(qc);
  };
  const close = () => {
    reset();
    setResult(null);
    setBooked('keep');
    setReason('');
    setReasonError(false);
    onClose();
  };

  // Someone else stopped the series (a refetch shows it): nothing left to stop, so close the sheet.
  const gone = !result && series.state !== 'active';
  useEffect(() => {
    if (visible && gone) close();
  }, [visible, gone]);

  return (
    <Sheet visible={visible} onClose={close} title={t('standing.stopTitle')} testID="stop-sheet">
      {result ? (
        <View style={styles.gap} testID="stop-summary">
          <Text>{result.cancelled?.length === 1 ? t('standing.summaryCancelledOne') : t('standing.summaryCancelled', { n: result.cancelled?.length ?? 0 })}</Text>
          <Button title={t('standing.done')} onPress={close} testID="stop-done" />
        </View>
      ) : (
        <>
          {error ? <Banner kind="error" message={errorText(error)} testID="stop-error" /> : null}
          <BookedChoice value={booked} onChange={setBooked} testID="stop-booked" />
          <TextField
            label={t('appointments.reason')}
            value={reason}
            onChangeText={(v) => {
              setReason(v);
              if (v.trim()) setReasonError(false);
            }}
            error={reasonError ? t('common.reasonRequired') : undefined}
            inputRef={reasonRef}
            maxLength={500}
            multiline
            testID="stop-reason"
          />
          {role === 'manager' ? <Text variant="muted">{t('standing.managerReason')}</Text> : null}
          <Button title={t('standing.stopConfirm')} onPress={() => void confirm()} disabled={!ready} loading={pending} testID="stop-confirm" />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  grow: { flex: 1, gap: 4 },
  bold: { fontWeight: '700' },
  choice: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, padding: 12 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 12, height: 12, borderRadius: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { borderWidth: 1, borderRadius: 12, padding: 12 },
  minutes: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  step: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepSymbol: { fontSize: 22, lineHeight: 26 },
  dim: { opacity: 0.4 },
});
