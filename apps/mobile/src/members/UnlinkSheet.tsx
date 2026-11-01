import type { Member, UnlinkCoupleBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { TextInput } from 'react-native';
import { useSubmit } from '../appointments/useSubmit';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { invalidateMembers, memberKeys, useCouple } from './queries';

/**
 * Unlink a couple (ruling 5): a required reason and the couple's own version, read when the sheet opens. The server
 * refuses while future couples sessions exist (COUPLE_HAS_FUTURE_SESSIONS); the sheet stays open with the message.
 * VERSION_CONFLICT refetches the couple and the member and keeps the reason.
 */
export function UnlinkSheet({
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
  const coupleId = member.couple_id;
  const couple = useCouple(visible ? coupleId : null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);

  const { submit, pending, error, reset } = useSubmit<UnlinkCoupleBody, unknown>(async (body, m) => {
    try {
      return await api.unlinkCouple(branchId, coupleId!, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        await Promise.all([
          qc
            .fetchQuery({
              queryKey: memberKeys.couple(branchId, coupleId!, role),
              queryFn: () => api.couple(branchId, coupleId!, role!),
              staleTime: 0,
            })
            .catch(() => undefined),
          qc
            .fetchQuery({
              queryKey: memberKeys.one(branchId, member.id, role),
              queryFn: () => api.member(branchId, member.id, role!),
              staleTime: 0,
            })
            .catch(() => undefined),
        ]);
      }
      throw e;
    }
  });

  const trimmed = reason.trim();
  const version = couple.data?.version;
  const confirm = async () => {
    if (version === undefined || !role) return;
    if (!trimmed) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
    const done = await submit({ reason: trimmed, expected_version: version });
    if (!done) return;
    await invalidateMembers(qc);
    setReason('');
    onDone();
    success(t('feedback.unlinked'));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('unlink.action')} testID="unlink-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="unlink-error" /> : null}
      {couple.isError ? <Banner kind="error" message={errorText(couple.error)} testID="unlink-load-error" /> : null}
      {member.partner ? <Text>{t('member.partner', { name: member.partner.display_name })}</Text> : null}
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
        testID="unlink-reason"
      />
      <Button
        title={t('unlink.confirm')}
        variant="danger"
        onPress={() => void confirm()}
        disabled={version === undefined}
        loading={pending}
        testID="unlink-confirm"
      />
    </Sheet>
  );
}
