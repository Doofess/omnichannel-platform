import { useRef, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { ExtendExpiryBody, Package } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { TextField } from '../ui/TextField';
import { extendPackageExpiry, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

export type ExtendExpiryDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  memberId: string;
  pkg: Package;
  /** A VERSION_CONFLICT: reload the member and the packages so the next press sends the new version; the input stays. */
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * A manager moves a package's expiry later, or removes it (D115, D222; the phone's ExtendExpirySheet); the reason is
 * required (D238 rule 3). The package's version goes with the request, so a stale one is refused. The date is a plain
 * date (Asia/Jerusalem), after the current expiry.
 */
export function ExtendExpiryDialog({ open, ...rest }: ExtendExpiryDialogProps) {
  return open ? <ExtendForm {...rest} /> : null;
}

function ExtendForm({ branchId, role, memberId, pkg, onConflict, onDone, onClose }: Omit<ExtendExpiryDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const current = Temporal.PlainDate.from(pkg.expires_on!);
  const earliest = current.add({ days: 1 }).toString();
  const [date, setDate] = useState(() => current.add({ months: 1 }, { overflow: 'constrain' }).toString());
  const [none, setNone] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [dateError, setDateError] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // The write sends the package's version, so that is what the block keys on (the page re-reads the packages too).
  const { blocked, markConflict } = useConflictBlock(pkg.version);

  const { submit, pending, failure, reset } = useSubmit<ExtendExpiryBody, Package>(async (body, m) => {
    const r = await extendPackageExpiry(branchId, memberId, pkg.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_version);
      onConflict();
    }
    return r;
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    // The read the conflict asked for has not supplied a newer package version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    const dateBad = !none && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < earliest);
    setDateError(dateBad);
    setReasonError(!trimmed);
    if (dateBad || !trimmed) {
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit({ expires_on: none ? null : date, expected_version: pkg.version, reason: trimmed });
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('packages.extendTitle')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => void confirm()}>
            {t('extend.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {none ? null : (
          <TextField
            label={t('extend.newDate')}
            type="date"
            value={date}
            min={earliest}
            onChange={(e) => {
              setDate(e.target.value);
              setDateError(false);
            }}
            {...(dateError ? { error: t('extend.dateInvalid') } : {})}
          />
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={none}
            onChange={(e) => {
              setNone(e.target.checked);
              setDateError(false);
            }}
          />
          <span>{t('packages.noExpiry')}</span>
        </label>
        <TextArea
          ref={reasonRef}
          label={t('appointments.reason')}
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
