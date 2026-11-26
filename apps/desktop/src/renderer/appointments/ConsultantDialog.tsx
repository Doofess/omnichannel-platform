import { useRef, useState } from 'react';
import type { Member, Provider, ReassignConsultantBody } from '@omni/api-contract';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { RequiredMark } from '../ui/RequiredMark';
import { TextArea } from '../ui/TextArea';
import { useConflictBlock } from '../members/useConflictBlock';
import { fetchMember, reassignConsultant, type ActingRole } from './api';
import './appointments.css';

/**
 * Change the member's assigned consultant (plan 21, ruling 6): an enabled consultant other than the current one and a
 * required reason. Titled as a choice for a member without one and as a change otherwise, as on the phone (issue 48).
 * A VERSION_CONFLICT reads the member again, so the next press sends the new version and the input stays. `onDone`
 * gets the member as the server now has it.
 */
export function ConsultantDialog({
  open,
  branchId,
  role,
  member,
  providers,
  onClose,
  onDone,
  onConflict,
}: {
  open: boolean;
  branchId: string;
  role: ActingRole;
  member: Member;
  /** Every provider of the branch; the ones with an enabled consultant profile other than the current one are offered. */
  providers: readonly Provider[];
  onClose: () => void;
  onDone: (member: Member) => void;
  /** A VERSION_CONFLICT: the page that shows the member reads it again too. */
  onConflict?: (() => void) | undefined;
}) {
  const t = useT();
  const failureText = useFailureText();
  const [picked, setPicked] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const [pickMissing, setPickMissing] = useState(false);
  // The version this dialog sends comes from its own read of the member (the `member` prop may be a stale copy).
  const [version, setVersion] = useState(member.version);
  const [readFailure, setReadFailure] = useState<Failure | null>(null);
  const readSeq = useRef(0);
  const { blocked, markConflict } = useConflictBlock(version);
  const currentId = member.assigned_consultant?.staff_id ?? null;
  const consultants = providers.filter(
    (p) => p.id !== currentId && p.provider_profiles.some((x) => x.kind === 'consultant' && x.enabled),
  );

  // Reads the member again for the version to send, and asks the page that shows the member to read it too.
  const reread = async () => {
    const mine = ++readSeq.current;
    const fresh = await fetchMember(branchId, member.id, role);
    // Reads can answer out of order: only the newest read's failure counts, and a version never goes down.
    if (mine === readSeq.current) setReadFailure(failureOf(fresh));
    if (fresh.ok) setVersion((v) => Math.max(v, fresh.data.version));
    onConflict?.();
  };

  const { submit, pending, failure, reset } = useSubmit<ReassignConsultantBody, Member>(async (body, m) => {
    const r = await reassignConsultant(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_member_version);
      // Not awaited: the button frees at once, and a press while this read runs reads again instead of sending.
      void reread();
    }
    return r;
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    // The read the conflict asked for has not supplied a newer version (or failed): read again instead of sending the old one.
    if (blocked) {
      await reread();
      return;
    }
    if (!picked) setPickMissing(true);
    if (!trimmed) setReasonMissing(true);
    if (!picked || !trimmed) {
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit({ consultant_staff_id: picked, expected_member_version: version, reason: trimmed });
    if (r?.ok) onDone(r.data);
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open={open}
      title={t(member.assigned_consultant === null ? 'consultant.chooseTitle' : 'consultant.changeTitle')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => void confirm()}>
            {t('consultant.confirm')}
          </Button>
        </>
      }
    >
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {readFailure ? <Banner tone="danger">{failureText(readFailure)}</Banner> : null}
      <p className="appt-lead">
        {t('consultant.choose')}
        <RequiredMark />
      </p>
      <div className="chip-row">
        {consultants.map((p) => (
          <button
            key={p.id}
            type="button"
            className="chip"
            data-consultant={p.id}
            aria-pressed={p.id === picked}
            onClick={() => {
              setPicked(p.id);
              setPickMissing(false);
            }}
          >
            {p.display_name}
          </button>
        ))}
      </div>
      {pickMissing ? <p className="field-error">{t('consultant.pickRequired')}</p> : null}
      {consultants.length === 0 ? <p className="appt-note">{t('consultant.none')}</p> : null}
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
