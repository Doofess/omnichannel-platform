import { useEffect, useRef, useState } from 'react';
import type { Member, UnlinkCoupleBody } from '@omni/api-contract';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchCouple } from '../appointments/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { unlinkCouple, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

export type UnlinkDialogProps = {
  branchId: string;
  role: ActingRole;
  member: Member;
  /** A VERSION_CONFLICT: reload the member (the couple is read again here); the reason stays. */
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Unlink a couple (plan 21 ruling 5; the phone's UnlinkSheet): a required reason and the couple's own version, read
 * when the dialog opens. The server refuses while future couples sessions exist (COUPLE_HAS_FUTURE_SESSIONS); the dialog
 * stays open with the message. A VERSION_CONFLICT reads the couple and the member again and keeps the reason. Mount it
 * only while it is open.
 */
export function UnlinkDialog({ branchId, role, member, onConflict, onDone, onClose }: UnlinkDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const coupleId = member.couple_id;
  const [version, setVersion] = useState<number | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // The write sends the couple's version, which only this dialog reads.
  const { blocked, markConflict } = useConflictBlock(version ?? '');

  // Reads can answer out of order: only the newest read's failure counts, and a version never goes down.
  const readSeq = useRef(0);
  const readCouple = async (live: () => boolean) => {
    if (!coupleId) return;
    const mine = ++readSeq.current;
    const r = await fetchCouple(branchId, coupleId, role);
    if (!live()) return;
    if (mine === readSeq.current) setLoadFailure(failureOf(r));
    if (r.ok) setVersion((v) => (v === null ? r.data.version : Math.max(v, r.data.version)));
  };
  useEffect(() => {
    let live = true;
    void readCouple(() => live);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per open
  }, [branchId, role, coupleId]);

  const { submit, pending, failure, reset } = useSubmit<UnlinkCoupleBody, unknown>(async (body, m) => {
    const r = await unlinkCouple(branchId, coupleId!, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_version);
      onConflict();
      void readCouple(() => true);
    }
    return r;
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    if (version === null || !coupleId) return;
    // The couple read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      void readCouple(() => true);
      return;
    }
    if (!trimmed) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    const r = await submit({ reason: trimmed, expected_version: version });
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('unlink.action')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={pending} disabled={version === null} onClick={() => void confirm()}>
            {t('unlink.confirm')}
          </Button>
        </>
      }
    >
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {loadFailure ? (
        <Banner tone="danger">
          {failureText(loadFailure)}
          {version === null ? (
            <>
              {' '}
              <Button variant="quiet" onClick={() => void readCouple(() => true)}>
                {t('common.retry')}
              </Button>
            </>
          ) : null}
        </Banner>
      ) : null}
      {member.partner ? <p className="appt-lead">{t('member.partner', { name: member.partner.display_name })}</p> : null}
      <TextArea
        ref={reasonRef}
        label={t('appointments.reason')}
        value={reason}
        required
        onChange={(v) => {
          setReason(v);
          if (v.trim()) setReasonMissing(false);
        }}
        {...(reasonMissing ? { error: t('common.reasonRequired') } : {})}
      />
    </Dialog>
  );
}
