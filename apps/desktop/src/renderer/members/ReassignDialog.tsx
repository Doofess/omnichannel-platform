import { useRef, useState } from 'react';
import type { Member, ReassignBody, ReassignResult } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { RequiredMark } from '../ui/RequiredMark';
import { TextArea } from '../ui/TextArea';
import { reassignTrainer, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import { useProviders } from './useMember';
import '../appointments/appointments.css';

export type ReassignDialogProps = {
  branchId: string;
  role: ActingRole;
  member: Member;
  /** A VERSION_CONFLICT: reload the member so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** The new trainer's name, for the summary window. */
  onDone: (trainerName: string) => void;
  onClose: () => void;
};

/**
 * Change the member's trainer (plan 21 ruling 3, D124, D136; the phone's ReassignSheet): an enabled trainer other than
 * the current one and a required reason. Choosing a trainer shows who replaces whom and that both are notified; the
 * confirm button is the confirmation. Sessions already booked with the old trainer stay and standing times stop. Mount
 * it only while it is open.
 */
export function ReassignDialog({ branchId, role, member, onConflict, onDone, onClose }: ReassignDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const { providers, failure: listFailure } = useProviders(branchId, role);
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const [pickMissing, setPickMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const { blocked, markConflict } = useConflictBlock(member.version);
  const current = member.assigned_trainer;
  const trainers = providers.filter((p) => p.id !== current?.staff_id && p.provider_profiles.some((x) => x.kind === 'trainer' && x.enabled));
  const pickedName = trainers.find((p) => p.id === picked)?.display_name ?? null;

  const { submit, pending, failure, reset } = useSubmit<ReassignBody, ReassignResult>(async (body, m) => {
    const r = await reassignTrainer(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_member_version);
      onConflict();
    }
    return r;
  });

  const trimmed = reason.trim();
  const confirm = async () => {
    // The member read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    if (!picked) setPickMissing(true);
    if (!trimmed) setReasonMissing(true);
    if (!picked || !trimmed) {
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit({ trainer_staff_id: picked, expected_member_version: member.version, reason: trimmed });
    if (r?.ok) onDone(pickedName ?? '');
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('reassign.action')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => void confirm()}>
            {t('reassign.confirm')}
          </Button>
        </>
      }
    >
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {listFailure ? <Banner tone="danger">{failureText(listFailure)}</Banner> : null}
      <p className="appt-lead">
        {t('reassign.choose')}
        <RequiredMark />
      </p>
      <div className="chip-row">
        {trainers.map((p) => (
          <button
            key={p.id}
            type="button"
            className="chip"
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
      {pickMissing ? <p className="field-error">{t('reassign.pickRequired')}</p> : null}
      {trainers.length === 0 && !listFailure ? <p className="appt-note">{t('reassign.none')}</p> : null}
      {pickedName ? (
        <p className="appt-lead">
          {current ? t('reassign.summary', { from: current.display_name, to: pickedName }) : t('reassign.firstSummary', { to: pickedName })}
        </p>
      ) : null}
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
      <p className="appt-note">{t('reassign.noteOld')}</p>
      <p className="appt-note">{t('reassign.noteStanding')}</p>
      {member.couple_id ? <p className="appt-note">{t('reassign.noteCouple')}</p> : null}
    </Dialog>
  );
}
