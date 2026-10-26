import type { Member, ReassignBody, ReassignResult } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { useSubmit } from '../appointments/useSubmit';
import { invalidateMembers, memberKeys, useTrainers } from './queries';

/**
 * Change the member's trainer (ruling 3, D124): an enabled trainer other than the current one and a required reason.
 * A VERSION_CONFLICT refetches the member, so the next press sends the new version; the reason and the choice stay.
 */
export function ReassignSheet({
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
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const currentId = member.assigned_trainer?.staff_id ?? null;
  const trainers = useTrainers().trainers.filter((p) => p.id !== currentId);

  const { submit, pending, error, reset } = useSubmit<ReassignBody, ReassignResult>(async (body, m) => {
    try {
      return await api.reassignTrainer(branchId, member.id, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        await qc
          .fetchQuery({
            queryKey: memberKeys.one(branchId, member.id, role),
            queryFn: () => api.member(branchId, member.id, role!),
            staleTime: 0,
          })
          .catch(() => undefined);
      }
      throw e;
    }
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    if (!picked || !trimmed || !role) return;
    const done = await submit({ trainer_staff_id: picked, expected_member_version: member.version, reason: trimmed });
    if (!done) return;
    await invalidateMembers(qc);
    setPicked(null);
    setReason('');
    onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('reassign.action')} testID="reassign-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="reassign-error" /> : null}
      <Text>{t('reassign.choose')}</Text>
      <View style={styles.wrap}>
        {trainers.map((p) => (
          <Chip
            key={p.id}
            testID={`trainer-${p.id}`}
            label={p.display_name}
            selected={p.id === picked}
            onPress={() => setPicked(p.id)}
          />
        ))}
      </View>
      {trainers.length === 0 ? <Text variant="muted">{t('reassign.none')}</Text> : null}
      <TextField
        label={t('appointments.reason')}
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        multiline
        testID="reassign-reason"
      />
      <Text variant="muted">{t('reassign.noteOld')}</Text>
      <Text variant="muted">{t('reassign.noteStanding')}</Text>
      {member.couple_id ? (
        <Text variant="muted" testID="reassign-couple-note">
          {t('reassign.noteCouple')}
        </Text>
      ) : null}
      <Button
        title={t('reassign.confirm')}
        onPress={() => void confirm()}
        disabled={!picked || !trimmed}
        loading={pending}
        testID="reassign-confirm"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
