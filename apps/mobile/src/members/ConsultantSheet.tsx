import type { Member, ReassignConsultantBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useSubmit } from '../appointments/useSubmit';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { useFeedback } from '../ui/Feedback';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { invalidateMembers, refetchMemberOnConflict, useConsultants } from './queries';

/**
 * Change the member's assigned consultant (plan 21, ruling 6): an enabled consultant other than the current one and a
 * required reason (the ReassignSheet pattern, D238 rule 3). A VERSION_CONFLICT refetches the member and keeps the input.
 */
export function ConsultantSheet({
  member,
  visible,
  onClose,
  onDone,
}: {
  member: Member;
  visible: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [pickError, setPickError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const currentId = member.assigned_consultant?.staff_id ?? null;
  const consultants = useConsultants().consultants.filter((p) => p.id !== currentId);

  const { submit, pending, error, reset } = useSubmit<ReassignConsultantBody, Member>(async (body, m) => {
    try {
      return await api.reassignConsultant(branchId, member.id, body, role!, m);
    } catch (e) {
      await refetchMemberOnConflict(qc, api, branchId, member.id, role!, e);
      throw e;
    }
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    if (!role) return;
    if (!picked) setPickError(true);
    if (!trimmed) setReasonError(true);
    if (!picked || !trimmed) {
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const name = consultants.find((p) => p.id === picked)?.display_name ?? '';
    const done = await submit({ consultant_staff_id: picked, expected_member_version: member.version, reason: trimmed });
    if (!done) return;
    await invalidateMembers(qc);
    setPicked(null);
    setReason('');
    onDone();
    success(t('feedback.consultantChanged', { name }));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('consultant.action')} testID="consultant-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="consultant-error" /> : null}
      <Text>{t('consultant.choose')}</Text>
      <View style={styles.wrap}>
        {consultants.map((p) => (
          <Chip
            key={p.id}
            testID={`consultant-${p.id}`}
            label={p.display_name}
            selected={p.id === picked}
            onPress={() => {
              setPicked(p.id);
              setPickError(false);
            }}
          />
        ))}
      </View>
      {pickError ? (
        <Text variant="danger" testID="consultant-pick-error">
          {t('consultant.pickRequired')}
        </Text>
      ) : null}
      {consultants.length === 0 ? <Text variant="muted">{t('consultant.none')}</Text> : null}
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
        testID="consultant-reason"
      />
      <Button title={t('consultant.confirm')} onPress={() => void confirm()} loading={pending} testID="consultant-confirm" />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
