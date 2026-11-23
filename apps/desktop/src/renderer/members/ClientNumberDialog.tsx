import { useRef, useState } from 'react';
import type { Member, UpdateClientNumberBody } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { TextField } from '../ui/TextField';
import { updateClientNumber } from './api';
import { useConflictBlock } from './useConflictBlock';
import type { MembershipDialogProps } from './ActivityDialog';
import '../appointments/appointments.css';

const CLIENT = /^[0-9]{4,5}$/;

/**
 * A manager corrects a member's client number (D305), with a required reason. It takes 4 or 5 digits (other characters
 * are dropped as typed); the current number is refused locally and nothing is sent.
 */
export function ClientNumberDialog({ open, ...rest }: MembershipDialogProps) {
  return open ? <ClientNumberForm {...rest} /> : null;
}

function ClientNumberForm({ branchId, role, member, onConflict, onDone, onClose }: Omit<MembershipDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const [number, setNumber] = useState('');
  const [numberError, setNumberError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(member.version);

  const { submit, pending, failure, reset } = useSubmit<UpdateClientNumberBody, Member>(async (body, m) => {
    const r = await updateClientNumber(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_member_version);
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
    const bad = !CLIENT.test(number) ? t('memberAdmin.clientNumberHint') : number === member.client_number ? t('memberAdmin.sameClientNumber') : null;
    setNumberError(bad);
    setReasonError(!trimmed);
    if (bad || !trimmed) {
      if (!bad && !trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit({ client_number: number, reason: trimmed, expected_member_version: member.version });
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
      title={t('memberAdmin.fixClientNumberTitle', { name: member.display_name })}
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
        <TextField
          label={t('memberAdmin.newClientNumber')}
          required
          dir="ltr"
          inputMode="numeric"
          autoComplete="off"
          value={number}
          onChange={(e) => {
            setNumber(e.target.value.replace(/[^0-9]/g, '').slice(0, 5));
            setNumberError(null);
          }}
          {...(numberError ? { error: numberError } : {})}
        />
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
