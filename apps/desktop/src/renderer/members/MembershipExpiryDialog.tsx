import { useRef, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { todayLocal } from '@omni/client-core';
import type { Member, MembershipExpiryBody } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { setMembershipExpiry } from './api';
import { useConflictBlock } from './useConflictBlock';
import { ExpiryInput } from './ExpiryInput';
import type { MembershipDialogProps } from './ActivityDialog';
import '../appointments/appointments.css';

/**
 * A manager sets or removes the membership expiry (D213, D335), with a required reason. The day counts through its end
 * (Asia/Jerusalem) and the date is today or later. It opens on the current expiry, or on today plus one month.
 */
export function MembershipExpiryDialog({ open, ...rest }: MembershipDialogProps) {
  return open ? <ExpiryForm {...rest} /> : null;
}

function ExpiryForm({ branchId, role, member, onConflict, onDone, onClose }: Omit<MembershipDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const today = todayLocal().toString();
  // The current expiry when it is still ahead; otherwise (none, or already passed) today plus one month.
  const [date, setDate] = useState(() => {
    const current = member.membership_expires_on;
    return current && current >= today ? current : Temporal.PlainDate.from(today).add({ months: 1 }, { overflow: 'constrain' }).toString();
  });
  const [none, setNone] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(member.version);

  const { submit, pending, failure, reset } = useSubmit<MembershipExpiryBody, Member>(async (body, m) => {
    const r = await setMembershipExpiry(branchId, member.id, body, role, m);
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
    // Today as of the press, not the last render: a dialog left open past midnight must not send yesterday.
    const dateBad = !none && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < todayLocal().toString());
    setDateError(dateBad);
    setReasonError(!trimmed);
    if (dateBad || !trimmed) {
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit({ expires_on: none ? null : date, expected_version: member.version, reason: trimmed });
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
      title={t('memberAdmin.expiryTitle', { name: member.display_name })}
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
        <ExpiryInput
          value={date}
          noExpiry={none}
          min={today}
          error={dateError ? t('memberAdmin.expiryPast') : undefined}
          onChange={(v) => {
            setDate(v.value);
            setNone(v.noExpiry);
            setDateError(false);
          }}
        />
        {none ? null : <p className="appt-note">{t('memberAdmin.expiryHint')}</p>}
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
