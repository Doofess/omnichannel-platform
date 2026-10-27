import type { ExtendExpiryBody, Package } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useSubmit } from '../appointments/useSubmit';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/Feedback';
import { Sheet } from '../ui/Sheet';
import { TextField } from '../ui/TextField';
import { ExpiryField } from './AddPackageSheet';
import { invalidateMembers, refetchMemberOnConflict } from './queries';

/**
 * A manager moves a package's expiry later, or removes it (D115, D222); the reason is required (D238 rule 3). The
 * package's version goes with the request, so a stale one is refused and the member's data is refetched.
 */
export function ExtendExpirySheet({
  memberId,
  pkg,
  visible,
  onClose,
  onDone,
}: {
  memberId: string;
  pkg: Package;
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
  const current = Temporal.PlainDate.from(pkg.expires_on!);
  const [date, setDate] = useState(() => current.add({ months: 1 }, { overflow: 'constrain' }));
  const [none, setNone] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);

  const { submit, pending, error, reset } = useSubmit<ExtendExpiryBody, Package>(async (body, m) => {
    try {
      return await api.extendPackageExpiry(branchId, memberId, pkg.id, body, role!, m);
    } catch (e) {
      await refetchMemberOnConflict(qc, api, branchId, memberId, role!, e);
      await invalidateMembers(qc);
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
    const done = await submit({
      expires_on: none ? null : date.toString(),
      expected_version: pkg.version,
      reason: trimmed,
    });
    if (!done) return;
    await invalidateMembers(qc);
    setReason('');
    onDone();
    success(t('feedback.expiryExtended'));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('packages.extend')} testID="extend-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="extend-error" /> : null}
      <ExpiryField
        value={date}
        onChange={setDate}
        min={current.add({ days: 1 })}
        none={none}
        onNone={setNone}
        prefix="extend"
      />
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
        testID="extend-reason"
      />
      <Button title={t('extend.confirm')} onPress={() => void confirm()} loading={pending} testID="extend-confirm" />
    </Sheet>
  );
}
