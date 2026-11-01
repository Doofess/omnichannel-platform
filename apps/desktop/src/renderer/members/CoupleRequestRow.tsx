import type { Member } from '@omni/api-contract';
import { localDate } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { useDateText } from '../calendar/dates';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { deskAnswerCoupleRequest, withdrawCoupleRequest, type ActingRole } from './api';

export type Request = NonNullable<Member['open_couple_request']>;

/** Who may act on an open link request (the phone's CoupleRequestRow): consultants and managers withdraw it, receptionists and managers answer for a member at the desk (D201). */
export const canWithdrawRequest = (role: ActingRole) => role === 'consultant' || role === 'manager';
export const canDeskAnswer = (role: ActingRole) => role === 'receptionist' || role === 'manager';

/**
 * The partner area while a link request is open (plan 21): each side's state, the last day to answer, the desk
 * answer for each member who has not answered, and Withdraw. A button only asks `onAsk`; the question and the write
 * are `RequestDialog`.
 */
export function CoupleRequestRow({
  member,
  request,
  role,
  onAsk,
}: {
  member: Member;
  request: Request;
  role: ActingRole;
  onAsk: (a: { kind: 'withdrawRequest'; request: Request } | { kind: 'deskAnswer'; request: Request; memberId: string; answer: 'confirm' | 'decline' }) => void;
}) {
  const { t, tAbout } = useLocale();
  const dates = useDateText();
  const sides = [
    { id: member.id, name: member.display_name, answered: Boolean(request.this_answer), form: member.form_of_address },
    { id: request.other_member_id, name: request.other_display_name, answered: Boolean(request.other_answer), form: request.other_form_of_address },
  ];
  return (
    <div className="mp-block" data-testid="partner-request">
      <h3 className="mp-title">{t('partner.pending')}</h3>
      {sides.map((s) => (
        <p key={s.id} className="mp-line">
          {t('partner.sideState', { name: s.name, state: tAbout(s.form, s.answered ? 'partner.answered' : 'partner.waiting') })}
        </p>
      ))}
      <p className="appt-note">{t('partner.expiresOn', { date: dates.long(localDate(request.expires_at)) })}</p>
      {canDeskAnswer(role)
        ? sides
            .filter((s) => !s.answered)
            .map((s) => (
              <div key={s.id} className="mp-row">
                <Button onClick={() => onAsk({ kind: 'deskAnswer', request, memberId: s.id, answer: 'confirm' })}>{t('partner.deskConfirm', { name: s.name })}</Button>
                <Button onClick={() => onAsk({ kind: 'deskAnswer', request, memberId: s.id, answer: 'decline' })}>{t('partner.deskDecline', { name: s.name })}</Button>
              </div>
            ))
        : null}
      {canWithdrawRequest(role) ? (
        <Button variant="danger" onClick={() => onAsk({ kind: 'withdrawRequest', request })}>
          {t('partner.withdraw')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The question before a withdraw or a desk answer, and the write. Mount it only while it is open. `request` is the
 * member's request as the page has it now: after a VERSION_CONFLICT the page reloads and the next press sends the new
 * version.
 */
export function RequestDialog({
  branchId,
  role,
  member,
  request,
  desk,
  onConflict,
  onDone,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  member: Member;
  request: Request;
  /** Present for a desk answer; absent for a withdraw. */
  desk?: { memberId: string; answer: 'confirm' | 'decline' } | undefined;
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const allowed = desk ? canDeskAnswer(role) : canWithdrawRequest(role);
  const submit = useSubmit<null, unknown>(async (_body, m) => {
    const r = desk
      ? await deskAnswerCoupleRequest(branchId, request.id, { member_id: desk.memberId, answer: desk.answer }, role, m)
      : await withdrawCoupleRequest(branchId, request.id, { expected_version: request.version }, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict();
    return r;
  });
  const name = desk ? (desk.memberId === member.id ? member.display_name : request.other_display_name) : '';
  const label = desk ? t(desk.answer === 'confirm' ? 'partner.deskConfirm' : 'partner.deskDecline', { name }) : t('partner.withdraw');
  const confirm = async () => {
    if (!allowed) return;
    const r = await submit.submit(null);
    if (r?.ok) onDone();
  };
  const close = () => {
    submit.reset();
    onClose();
  };
  return (
    <ConfirmDialog
      open
      title={label}
      body={t('partner.summary', { a: member.display_name, b: request.other_display_name })}
      confirmLabel={label}
      confirmDisabled={!allowed}
      {...(desk ? {} : { tone: 'danger' as const })}
      onConfirm={() => void confirm()}
      pending={submit.pending}
      failure={submit.failure}
      onClose={close}
    />
  );
}
