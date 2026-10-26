import type { Appointment, DurationBody, OverlapConflict } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useWhenLines } from '../appointments/useWhen';
import { clampMinutes, MAX_MINUTES, MIN_MINUTES, STEP_MINUTES } from '../members/slots';
import { invalidateMembers } from '../members/queries';
import { Step } from '../members/SeriesForm';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { OverlapSheet } from './OverlapSheet';
import { apptKeys } from './queries';
import { formatTime } from './time';
import { useSubmit } from './useSubmit';

const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';

/**
 * Change an appointment's length (D168, ruling 11): minutes in steps of 15 (15 to 240), a required reason and the new
 * end time. Slot errors keep the sheet open with the message. A member overlap opens the overlap sheet; confirming
 * resends the same body with the server's token (a changed body gets a new Idempotency-Key from `useSubmit`).
 */
export function DurationSheet({
  appt,
  visible,
  onClose,
  onDone,
}: {
  appt: Appointment;
  visible: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { t } = useLocale();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const [minutes, setMinutes] = useState(appt.duration_minutes);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string; key: string } | null>(null);
  const trimmed = reason.trim();
  const changed = minutes !== appt.duration_minutes;
  const base: DurationBody | null = changed
    ? { duration_minutes: minutes, expected_version: appt.version, confirmed: true, reason: trimmed }
    : null;
  const baseKey = JSON.stringify(base);
  const endsAt = Temporal.Instant.from(appt.starts_at).add({ minutes }).toString();

  const { submit, pending, error, reset } = useSubmit<DurationBody, Appointment>(async (body, m) => {
    try {
      return await api.changeDuration(branchId, appt.id, body, role!, m);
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
        } else if (e.code === OVERLAP && e.overlapConfirmation) {
          setOverlap({ conflicts: e.conflicts, token: e.overlapConfirmation, key: JSON.stringify(body) });
        }
      }
      throw e;
    }
  });

  const run = async (token?: string) => {
    if (!base || !role) return;
    if (!trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    const done = await submit(token ? { ...base, overlap_confirmation: token } : base);
    if (!done) return;
    await invalidateMembers(qc);
    setOverlap(null);
    setReason('');
    onDone();
    success(t('feedback.duration'), whenLines(done, { provider: true }));
  };

  const close = () => {
    reset();
    setOverlap(null);
    onClose();
  };

  const shownError = error && !(isApiProblem(error) && error.code === OVERLAP) ? error : null;
  const banner = shownError ? <Banner kind="error" message={errorText(shownError)} testID="duration-error" /> : null;

  if (overlap) {
    return (
      <OverlapSheet
        conflicts={overlap.conflicts}
        pending={pending}
        banner={banner}
        onClose={close}
        onConfirm={() => void run(overlap.key === baseKey ? overlap.token : undefined)}
      />
    );
  }

  return (
    <Sheet visible={visible} onClose={close} title={t('duration.action')} testID="duration-sheet">
      {banner}
      <View style={styles.row}>
        <Step
          symbol="−"
          label={t('standing.minutesLess')}
          disabled={minutes <= MIN_MINUTES}
          onPress={() => setMinutes((v) => clampMinutes(v - STEP_MINUTES))}
          testID="duration-less"
        />
        <Text variant="title" testID="duration-value">
          {t('standing.slotMinutes', { n: minutes })}
        </Text>
        <Step
          symbol="+"
          label={t('standing.minutesMore')}
          disabled={minutes >= MAX_MINUTES}
          onPress={() => setMinutes((v) => clampMinutes(v + STEP_MINUTES))}
          testID="duration-more"
        />
      </View>
      <Text testID="duration-end">{t('duration.newEnd', { time: `⁦${formatTime(endsAt)}⁩` })}</Text>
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
        testID="duration-reason"
      />
      <Button
        title={t('duration.confirm')}
        onPress={() => void run()}
        disabled={!base}
        loading={pending}
        testID="duration-confirm"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
