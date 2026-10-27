import type { Appointment, CancelBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Switch, TextInput, View } from 'react-native';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useWhenLines } from '../appointments/useWhen';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { apptKeys, invalidateBooking } from './queries';
import { useSubmit } from './useSubmit';

/**
 * Cancel with a required reason (ruling 10). Workout kinds can return the workout, on by default (D105/D131);
 * funded consultant meetings (counselling) can too; a legacy one sends no `return_credit`. A VERSION_CONFLICT refetches the appointment, so the next press sends the
 * new version; the typed reason stays.
 */
export function CancelSheet({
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
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [returnCredit, setReturnCredit] = useState(true);
  // A workout, or a funded counselling meeting (plan 21): a legacy meeting took nothing, so it has nothing to return.
  const workout = appt.provider.kind === 'trainer';
  const counselling = appt.provider.kind === 'consultant' && !appt.unfunded_legacy;
  const returnable = workout || counselling;

  const { submit, pending, error, reset } = useSubmit<CancelBody, Appointment>(async (body, m) => {
    try {
      return await api.cancelAppointment(branchId, appt.id, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        await qc
          .fetchQuery({
            queryKey: apptKeys.one(branchId, appt.id, role),
            queryFn: () => api.appointment(branchId, appt.id, role!),
            staleTime: 0,
          })
          .catch(() => undefined);
      }
      throw e;
    }
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    if (!role) return;
    if (!trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    const body: CancelBody = {
      expected_version: appt.version,
      confirmed: true,
      reason: trimmed,
      ...(returnable ? { return_credit: returnCredit } : {}),
    };
    const done = await submit(body);
    if (!done) return;
    await invalidateBooking(qc);
    setReason('');
    onDone();
    success(t('feedback.cancelled'), whenLines(done));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('appointments.cancelAction')} testID="cancel-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="cancel-error" /> : null}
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
        testID="cancel-reason"
      />
      {returnable ? (
        <View style={styles.row}>
          <Text style={styles.grow}>{t(counselling ? 'appointments.returnCounselling' : 'appointments.returnCredit')}</Text>
          <Switch
            testID="cancel-return-credit"
            value={returnCredit}
            onValueChange={setReturnCredit}
            accessibilityLabel={t(counselling ? 'appointments.returnCounselling' : 'appointments.returnCredit')}
          />
        </View>
      ) : null}
      <Button
        title={t('appointments.cancelConfirm')}
        variant="danger"
        onPress={() => void confirm()}
        loading={pending}
        testID="cancel-confirm"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', marginVertical: 12 },
  grow: { flex: 1 },
});
