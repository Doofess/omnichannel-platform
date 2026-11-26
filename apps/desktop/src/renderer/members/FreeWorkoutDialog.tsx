import { useRef, useState } from 'react';
import type { FreeWorkoutBody, Member } from '@omni/api-contract';
import { todayLocal } from '@omni/client-core';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { giveFreeWorkout, requestFreeWorkout } from '../requests/api';
import type { ActingRole } from './api';
import { ExpiryInput } from './ExpiryInput';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

export type FreeWorkoutDialogProps = {
  branchId: string;
  role: ActingRole;
  /** The member as the page last read it: its version and partner are current after a reload. */
  member: Member;
  /** `give` (credits.grant_free_workout): confirm, then add. `ask` (credits.request_free_workout): send a request. */
  mode: 'give' | 'ask';
  /** The write is done: the summary window's title. */
  onDone: (title: string) => void;
  /** VERSION_CONFLICT or COUPLE_REQUIRED: reload the member so the next press sends the new version and kinds. */
  onConflict: () => void;
  onClose: () => void;
};

type Kind = 'personal' | 'couples';

/**
 * A free workout from the member page (D308): a manager gives it after a centred confirmation naming the member (or both
 * partners); a requester sends a request with no second window. The couples kind is offered only while the member has a
 * partner; once a reload shows the link gone, personal is the kind sent. Neither action depends on the member being active.
 */
export function FreeWorkoutDialog({ branchId, role, member, mode, onDone, onConflict, onClose }: FreeWorkoutDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const today = todayLocal().toString();
  const give = mode === 'give';
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [picked, setPicked] = useState<Kind>('personal');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [expiry, setExpiry] = useState(today);
  const [noExpiry, setNoExpiry] = useState(true);
  const [expiryError, setExpiryError] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const partner = member.partner;
  const kind: Kind = picked === 'couples' && partner ? 'couples' : 'personal';
  const trimmed = reason.trim();
  // Only a give carries the member's version; a request sends none, so it has nothing to block on.
  const { blocked, markConflict } = useConflictBlock(member.version);

  const { submit, pending, failure, reset } = useSubmit<FreeWorkoutBody | { kind: Kind; reason: string }, unknown>(async (body, m) => {
    const r = give ? await giveFreeWorkout(branchId, member.id, body as FreeWorkoutBody, role, m) : await requestFreeWorkout(branchId, member.id, body as { kind: Kind; reason: string }, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT' && 'expected_member_version' in body) markConflict(body.expected_member_version);
    if (!r.ok && 'problem' in r && (r.problem.code === 'VERSION_CONFLICT' || r.problem.code === 'COUPLE_REQUIRED')) onConflict();
    // The partner is gone: back to the form (error shown, no couples choice) so the kind is never switched under a confirm.
    if (!r.ok && 'problem' in r && r.problem.code === 'COUPLE_REQUIRED') setConfirming(false);
    return r;
  });

  const send = async () => {
    // The member read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    const base = { kind, reason: trimmed };
    const r = await submit(give ? { ...base, ...(noExpiry ? {} : { expires_on: expiry }), expected_member_version: member.version } : base);
    if (r?.ok) onDone(t(give ? 'feedback.freeGiven' : 'feedback.requestSent'));
  };

  // The form's button: validate, then (give) open the confirmation or (ask) send.
  const next = () => {
    const expiryBad = give && !noExpiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today);
    setReasonError(!trimmed);
    setExpiryError(expiryBad);
    if (!trimmed) {
      reasonRef.current?.focus();
      return;
    }
    if (expiryBad) return;
    if (give) setConfirming(true);
    else void send();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <>
      <Dialog
        open
        title={t(give ? 'free.giveTitle' : 'free.askTitle')}
        onClose={close}
        closeDisabled={pending}
        actions={
          <>
            <Button variant="quiet" onClick={close} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" busy={!give && pending} disabled={give && confirming} onClick={next}>
              {t(give ? 'free.confirm' : 'free.send')}
            </Button>
          </>
        }
      >
        <div className="book-form">
          {!confirming && failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
          <div className="chip-row">
            {(partner ? (['personal', 'couples'] as const) : (['personal'] as const)).map((k) => (
              <button key={k} type="button" className="chip" data-kind={k} aria-pressed={kind === k} onClick={() => setPicked(k)}>
                {t(k === 'personal' ? 'free.kindPersonal' : 'free.kindCouples')}
              </button>
            ))}
          </div>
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
          {give ? (
            <ExpiryInput
              value={expiry}
              noExpiry={noExpiry}
              min={today}
              onChange={(v) => {
                setExpiry(v.value);
                setNoExpiry(v.noExpiry);
                setExpiryError(false);
              }}
              {...(expiryError ? { error: t('packages.expiryPast') } : {})}
            />
          ) : null}
        </div>
      </Dialog>
      {give && confirming ? (
        <ConfirmDialog
          open
          title={t('free.confirmTitle')}
          body={kind === 'couples' && partner ? t('free.confirmBodyCouples', { a: member.display_name, b: partner.display_name }) : t('free.confirmBody', { name: member.display_name })}
          confirmLabel={t('free.confirm')}
          pending={pending}
          failure={failure}
          onClose={() => {
            reset();
            setConfirming(false);
          }}
          onConfirm={() => void send()}
        />
      ) : null}
    </>
  );
}
