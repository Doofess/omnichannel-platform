import { useRef, useState } from 'react';
import type { ApproveCreditRequestBody, CreditRequest, RejectCreditRequestBody, WithdrawCreditRequestBody } from '@omni/api-contract';
import { todayLocal } from '@omni/client-core';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { ExpiryInput } from '../members/ExpiryInput';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { approveCreditRequest, rejectCreditRequest, withdrawCreditRequest, type ActingRole } from './api';
import type { DecideMode } from './RequestCard';
import './requests.css';

export type DecideDialogProps = {
  branchId: string;
  role: ActingRole;
  /** The row as last read; null or not open: the window says it is closed and Confirm stays off. */
  request: CreditRequest | null;
  mode: DecideMode;
  onDone: (r: CreditRequest) => void;
  /** REQUEST_CLOSED or VERSION_CONFLICT: read the lists again so `request` is current. */
  onStale: () => Promise<void>;
  onClose: () => void;
};

const CLOSED: Failure = { kind: 'problem', code: 'REQUEST_CLOSED', problem: { status: 409, code: 'REQUEST_CLOSED', fieldErrors: [] } };

/**
 * The centred window that approves, rejects or withdraws a request (D278, D327). Approve and reject take an optional note;
 * approving a free workout also takes an optional expiry ("no expiry" by default, never in the past). The version sent is
 * the row's as last read, so after a conflict and a reload the next press sends the new one.
 */
export function DecideDialog({ branchId, role, request, mode, onDone, onStale, onClose }: DecideDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const today = todayLocal().toString();
  const [note, setNote] = useState('');
  const [expiry, setExpiry] = useState(today);
  const [noExpiry, setNoExpiry] = useState(true);
  const [expiryError, setExpiryError] = useState(false);
  const stale = useRef(onStale);
  stale.current = onStale;

  const { submit, pending, failure, reset } = useSubmit<ApproveCreditRequestBody | RejectCreditRequestBody | WithdrawCreditRequestBody, CreditRequest>(
    async (body, m) => {
      const id = request!.id;
      const r =
        mode === 'approve'
          ? await approveCreditRequest(branchId, id, body as ApproveCreditRequestBody, role, m)
          : mode === 'reject'
            ? await rejectCreditRequest(branchId, id, body as RejectCreditRequestBody, role, m)
            : await withdrawCreditRequest(branchId, id, body as WithdrawCreditRequestBody, role, m);
      if (!r.ok && 'problem' in r && (r.problem.code === 'REQUEST_CLOSED' || r.problem.code === 'VERSION_CONFLICT')) await stale.current();
      return r;
    },
  );

  const isOpen = request !== null && request.state === 'open';
  const free = request?.kind === 'free_workout';
  const withExpiry = mode === 'approve' && free;
  const withNote = mode !== 'withdraw';

  const confirm = async () => {
    if (!isOpen) return;
    if (withExpiry && !noExpiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today)) {
      setExpiryError(true);
      return;
    }
    const trimmed = note.trim();
    const body = {
      ...(withNote && trimmed ? { note: trimmed } : {}),
      expected_version: request.version,
      ...(withExpiry && !noExpiry ? { expires_on: expiry } : {}),
    };
    const r = await submit(body);
    if (r?.ok) onDone(r.data);
  };
  const close = () => {
    reset();
    onClose();
  };

  const a = request?.member.display_name ?? '';
  const b = request?.partner?.display_name ?? '';
  const couples = request?.partner != null;
  const body =
    mode === 'reject'
      ? t('requests.rejectBody')
      : mode === 'withdraw'
        ? t('requests.withdrawBody')
        : free
          ? couples
            ? t('requests.approveFreeCouples', { a, b })
            : t('requests.approveFree', { name: a })
          : couples
            ? t('requests.approveNoChargeCouples', { a, b })
            : t('requests.approveNoCharge', { name: a });
  const title = t(mode === 'approve' ? 'requests.approveTitle' : mode === 'reject' ? 'requests.rejectTitle' : 'requests.withdrawTitle');
  const label = t(mode === 'approve' ? 'requests.approve' : mode === 'reject' ? 'requests.reject' : 'requests.withdraw');

  return (
    <Dialog
      open
      title={title}
      onClose={close}
      closeDisabled={pending}
      className="rq-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant={mode === 'reject' ? 'danger' : 'primary'} busy={pending} disabled={!isOpen} onClick={() => void confirm()}>
            {label}
          </Button>
        </>
      }
    >
      <div className="rq-form">
        {!isOpen ? <Banner tone="danger">{failureText(CLOSED)}</Banner> : failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {isOpen ? <p className="rq-body">{body}</p> : null}
        {isOpen && withNote ? <TextArea label={t('requests.note')} value={note} onChange={setNote} /> : null}
        {isOpen && withExpiry ? (
          <ExpiryInput
            value={expiry}
            noExpiry={noExpiry}
            min={today}
            {...(expiryError ? { error: t('packages.expiryPast') } : {})}
            onChange={(v) => {
              setExpiry(v.value);
              setNoExpiry(v.noExpiry);
              setExpiryError(false);
            }}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

/** The feedback title that ends a finished decision. */
export const doneTitle = (mode: DecideMode) =>
  mode === 'approve' ? ('feedback.requestApproved' as const) : mode === 'reject' ? ('feedback.requestRejected' as const) : ('feedback.requestWithdrawn' as const);
