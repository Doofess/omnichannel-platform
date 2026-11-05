import { useRef, useState } from 'react';
import type { ActivityBody, Member } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { setMemberActivity, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

export type MembershipDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  /** The member as the page last read them: after a VERSION_CONFLICT the next press sends this newer version. */
  member: Member;
  /** A VERSION_CONFLICT: read the member again so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** The write succeeded; `answered` is the member the server returned. */
  onDone: (answered: Member) => void;
  onClose: () => void;
};

/**
 * A manager switches a membership active or inactive (D098, D345), with a required reason. One step: the title, the text
 * and the reason are the confirmation. It sends the opposite of the state it opened on, with the version the page last read.
 */
export function ActivityDialog({ open, ...rest }: MembershipDialogProps) {
  return open ? <ActivityForm {...rest} /> : null;
}

function ActivityForm({ branchId, role, member, onConflict, onDone, onClose }: Omit<MembershipDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  // The direction the manager opened the dialog for; a re-read after a conflict changes the version, never the intent.
  const [activating] = useState(() => !member.active);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(member.version);

  const { submit, pending, failure, reset } = useSubmit<ActivityBody, Member>(async (body, m) => {
    const r = await setMemberActivity(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_version);
      onConflict();
    }
    return r;
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    if (finished.current) return;
    // The member read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    setReasonError(!trimmed);
    if (!trimmed) {
      reasonRef.current?.focus();
      return;
    }
    const r = await submit({ active: activating, expected_version: member.version, reason: trimmed });
    if (r?.ok) {
      finished.current = true;
      onDone(r.data);
    }
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t(activating ? 'memberAdmin.activateTitle' : 'memberAdmin.deactivateTitle', { name: member.display_name })}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => void confirm()}>
            {t('staff.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <p>{t(activating ? 'memberAdmin.activateBody' : 'memberAdmin.deactivateBody')}</p>
        <TextArea
          ref={reasonRef}
          label={t('staff.reason')}
          value={reason}
          required
          onChange={(v) => {
            setReason(v);
            if (v.trim()) setReasonError(false);
          }}
          {...(reasonError ? { error: t('common.reasonRequired') } : {})}
        />
      </div>
    </Dialog>
  );
}
