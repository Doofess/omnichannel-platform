import { useState } from 'react';
import type { CreateCoupleRequestBody, Member } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { MemberSearch } from '../appointments/MemberSearch';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { createCoupleRequest, type ActingRole } from './api';
import '../appointments/appointments.css';

export type LinkPartnerDialogProps = {
  branchId: string;
  role: ActingRole;
  member: Member;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Link this member with a partner (plan 21 ruling 4, D224; the phone's LinkPartner): the search is narrowed to the
 * member's own trainer, and the member themself, a member already in a couple and an inactive member are listed but
 * cannot be picked. The summary names both. Confirming sends a link request that both members must confirm. Mount it
 * only while it is open.
 */
export function LinkPartnerDialog({ branchId, role, member, onDone, onClose }: LinkPartnerDialogProps) {
  const { t, tAbout } = useLocale();
  const failureText = useFailureText();
  const [picked, setPicked] = useState<Member | null>(null);
  const trainerId = member.assigned_trainer?.staff_id ?? null;

  const { submit, pending, failure, reset } = useSubmit<CreateCoupleRequestBody, unknown>((body, m) =>
    createCoupleRequest(branchId, body, role, m),
  );

  const reasonOf = (m: Member): string | null => {
    if (m.id === member.id) return tAbout(m.form_of_address, 'partner.self');
    if (m.couple_id) return tAbout(m.form_of_address, 'partner.linked');
    if (!m.active) return t('appointments.memberInactive');
    return null;
  };
  const confirm = async () => {
    if (!picked) return;
    const r = await submit({ member_ids: [member.id, picked.id] });
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('partner.link')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} disabled={!picked || !trainerId} onClick={() => void confirm()}>
            {t('partner.confirm')}
          </Button>
        </>
      }
    >
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <p className="appt-lead">{member.display_name}</p>
      {trainerId ? (
        <>
          <p className="appt-lead">{t('partner.choose')}</p>
          <p className="appt-note">{t('partner.sameTrainer')}</p>
          <MemberSearch branchId={branchId} role={role} value={picked} onChange={setPicked} trainerId={trainerId} disabledReason={reasonOf} />
          {picked ? <p className="appt-lead">{t('partner.summary', { a: member.display_name, b: picked.display_name })}</p> : null}
          <p className="appt-note">{t('partner.window')}</p>
        </>
      ) : (
        <p className="appt-note">{t('partner.needTrainer')}</p>
      )}
    </Dialog>
  );
}
