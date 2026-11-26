import { useState } from 'react';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import type { LinkCoupleBody, Member } from '@omni/api-contract';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchMember } from '../appointments/api';
import { MemberSearch } from '../appointments/MemberSearch';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { linkCouple, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

export type LinkPartnerDialogProps = {
  branchId: string;
  role: ActingRole;
  member: Member;
  /** A VERSION_CONFLICT or MEMBER_ALREADY_LINKED: the page reloads; the window stays with its message. */
  onConflict: () => void;
  onDone: (partner: Member) => void;
  onClose: () => void;
};

/**
 * Why `candidate` cannot be the partner of `member`, in the words the picker shows beside it: the member themself, a
 * member already in a couple, an inactive member (D098). Null when they can be picked. The sale picker uses it too.
 */
export function partnerBlockReason(candidate: Member, member: Member, { t, tAbout }: Pick<ReturnType<typeof useLocale>, 't' | 'tAbout'>): string | null {
  if (candidate.id === member.id) return tAbout(candidate.form_of_address, 'partner.self');
  if (candidate.couple_id) return tAbout(candidate.form_of_address, 'partner.linked');
  if (!candidate.bookable) return t('appointments.memberInactive');
  return null;
}

/**
 * Link this member with a partner (D315, D323): the search is narrowed to the member's own trainer, and the member
 * themself, a member already in a couple and an inactive member are listed but cannot be picked. Pressing Link opens
 * the centred confirmation window naming both (D278); only confirming sends the link, with both versions. Mount it
 * only while it is open.
 */
export function LinkPartnerDialog({ branchId, role, member, onConflict, onDone, onClose }: LinkPartnerDialogProps) {
  const locale = useLocale();
  const { t } = locale;
  const [picked, setPicked] = useState<Member | null>(null);
  const [confirming, setConfirming] = useState(false);
  const trainerId = member.assigned_trainer?.staff_id ?? null;
  const failureText = useFailureText();
  // How many partner reads have landed. The block lifts when the member read (a new `member` object) and a partner read
  // have landed after the conflict; picking another partner does not lift it.
  const [partnerReads, setPartnerReads] = useState(0);
  const [readFailure, setReadFailure] = useState<Failure | null>(null);
  const { blocked, markConflict } = useConflictBlock('link', [member, partnerReads]);

  // The picked partner keeps its search-snapshot version and the page's reload does not refresh it: read it here.
  const refreshPartner = async (id: string) => {
    const fresh = await fetchMember(branchId, id, role);
    setReadFailure(failureOf(fresh));
    if (!fresh.ok) return;
    setPartnerReads((n) => n + 1);
    // A late answer applies only while it is still the picked partner and not older than what is held (versions only go up).
    setPicked((cur) => (cur && cur.id === id && fresh.data.version >= cur.version ? fresh.data : cur));
  };

  const { submit, pending, failure, reset } = useSubmit<LinkCoupleBody, unknown>(async (body, m) => {
    const r = await linkCouple(branchId, body, role, m);
    if (!r.ok && 'problem' in r && (r.problem.code === 'VERSION_CONFLICT' || r.problem.code === 'MEMBER_ALREADY_LINKED')) {
      if (r.problem.code === 'VERSION_CONFLICT') {
        markConflict('link');
        // Read the partner again so the next Link sends the current version.
        void refreshPartner(body.member_ids[1]);
      }
      onConflict();
    }
    return r;
  });

  // Reads the member (the page) and the partner again, for a press while blocked and for Try again.
  const readAgain = (partnerId: string) => {
    onConflict();
    void refreshPartner(partnerId);
  };
  const readFailureBanner = readFailure ? (
    <Banner tone="danger">
      {failureText(readFailure)}{' '}
      {picked ? (
        <Button variant="quiet" onClick={() => readAgain(picked.id)}>
          {t('common.retry')}
        </Button>
      ) : null}
    </Banner>
  ) : null;

  const send = async () => {
    if (!picked) return;
    // The reads the conflict asked for have not supplied a newer version: read again instead of sending the old ones.
    if (blocked) {
      readAgain(picked.id);
      return;
    }
    const r = await submit({ member_ids: [member.id, picked.id], expected_member_versions: [member.version, picked.version] });
    if (r?.ok) onDone(picked);
  };
  const close = () => {
    reset();
    onClose();
  };

  if (confirming && picked) {
    return (
      <ConfirmDialog
        open
        title={t('partner.linkTitle')}
        body={
          <>
            {t('partner.summary', { a: member.display_name, b: picked.display_name })}
            {readFailureBanner}
          </>
        }
        confirmLabel={t('partner.confirm')}
        onConfirm={() => void send()}
        pending={pending}
        failure={failure}
        onClose={() => {
          reset();
          setConfirming(false);
        }}
      />
    );
  }

  return (
    <Dialog
      open
      title={t('partner.linkTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!picked || !trainerId} onClick={() => setConfirming(true)}>
            {t('partner.confirm')}
          </Button>
        </>
      }
    >
      <p className="appt-lead">{member.display_name}</p>
      {readFailureBanner}
      {trainerId ? (
        <>
          <p className="appt-lead">{t('partner.choose')}</p>
          <p className="appt-note">{t('partner.sameTrainer')}</p>
          <MemberSearch required branchId={branchId} role={role} value={picked} onChange={setPicked} trainerId={trainerId} disabledReason={(m) => partnerBlockReason(m, member, locale)} />
          {picked ? <p className="appt-lead">{t('partner.summary', { a: member.display_name, b: picked.display_name })}</p> : null}
        </>
      ) : (
        <p className="appt-note">{t('partner.needTrainer')}</p>
      )}
    </Dialog>
  );
}
