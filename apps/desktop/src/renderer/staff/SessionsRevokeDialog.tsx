import { useState } from 'react';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useFeedback } from '../ui/FeedbackDialog';
import { TextField } from '../ui/TextField';
import { revokeStaffSessions, type ActingRole } from './api';

const REASON_CHARS = 200;

/**
 * "Sign out of all devices" for one staff member (S06; `staff.sessions_revoke`): the question names the person and asks for
 * the reason the server requires (1 to 200 characters). A blank reason sends nothing. One write per confirm press; a refusal
 * stays in the window; on success the note `sessions.revoked` is shown and the window closes.
 */
export function SessionsRevokeDialog({
  branchId,
  role,
  staffId,
  name,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  staffId: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const { submit, pending, failure, reset } = useSubmit<string, unknown>((text, m) => revokeStaffSessions(branchId, staffId, { reason: text }, role, m));
  const confirm = async () => {
    const text = reason.trim();
    if (text === '') {
      setMissing(true);
      return;
    }
    const r = await submit(text);
    if (r?.ok) {
      success(t('sessions.revoked', { name }));
      onClose();
    }
  };
  return (
    <ConfirmDialog
      open
      title={t('sessions.revokeTitle')}
      body={
        <>
          <p>{t('sessions.revokeConfirm', { name })}</p>
          <TextField
            label={t('staff.reason')}
            data-testid="staff-revoke-reason"
            autoComplete="off"
            maxLength={REASON_CHARS}
            value={reason}
            required
            onChange={(e) => (setReason(e.target.value), setMissing(false))}
            {...(missing ? { error: t('common.reasonRequired') } : {})}
          />
        </>
      }
      confirmLabel={t('sessions.revoke')}
      tone="danger"
      onConfirm={() => void confirm()}
      pending={pending}
      failure={failure}
      onClose={() => {
        reset();
        onClose();
      }}
    />
  );
}
