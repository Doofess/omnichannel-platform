import type { Temporal } from 'temporal-polyfill';
import type { CreditRequest } from '@omni/api-contract';
import { isOwn, mayDecide, mayWithdraw, requestAge, type RequestPowers } from '@omni/client-core/requests';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';
import { formatWhen } from '../inbox/api';
import { Button } from '../ui/Button';
import type { ActingRole } from './api';
import './requests.css';

export type DecideMode = 'approve' | 'reject' | 'withdraw';

const STATE_LABEL: Partial<Record<string, StringKey>> = {
  approved: 'requests.stateApproved',
  rejected: 'requests.stateRejected',
  withdrawn: 'requests.stateWithdrawn',
};

/** One request: what, for whom, who asked and why, and the buttons the acting role's rules allow. A decided row is read-only. */
export function RequestCard({
  request,
  role,
  powers,
  ownStaffId,
  now,
  onAct,
}: {
  request: CreditRequest;
  role: ActingRole;
  powers: RequestPowers;
  ownStaffId: string | undefined;
  now: Temporal.Instant;
  onAct: (mode: DecideMode) => void;
}) {
  const { t, lang } = useLocale();
  const open = request.state === 'open';
  const couples = request.partner !== null;
  const kind: StringKey =
    request.kind === 'free_workout' ? (couples ? 'requests.kindFreeCouples' : 'requests.kindFree') : 'requests.kindNoCharge';
  const age = requestAge(request.created_at, now);
  const ageText =
    age.unit === 'today' ? t('requests.ageToday') : age.unit === 'yesterday' ? t('requests.ageYesterday') : t('requests.ageDays', { n: age.n });
  const decide = mayDecide(request, powers, ownStaffId);
  const withdraw = mayWithdraw(request, powers, ownStaffId, role);
  const mine = open && isOwn(request, ownStaffId);
  const stateKey = STATE_LABEL[request.state];

  return (
    <article className="rq-card" data-request={request.id} data-state={request.state}>
      <header className="rq-head">
        <h3 className="rq-kind">{t(kind)}</h3>
        {open ? <span className="rq-age">{ageText}</span> : stateKey ? <span className="rq-state" data-state={request.state}>{t(stateKey)}</span> : null}
      </header>
      <p className="rq-member">{couples ? `${request.member.display_name} + ${request.partner!.display_name}` : request.member.display_name}</p>
      {request.appointment ? <p className="rq-meta">{t('requests.session', { when: formatWhen(request.appointment.starts_at, lang) })}</p> : null}
      {/* Typed text stays as written (S11, D519): the line takes its direction from its own text, as a tour's cancel note does. */}
      <p className="rq-reason" dir="auto">
        {request.reason}
      </p>
      <p className="rq-meta">{t('requests.by', { name: request.requested_by.display_name })}</p>
      {request.decided_by ? <p className="rq-meta">{t('requests.decidedBy', { name: request.decided_by.display_name })}</p> : null}
      {request.decision_note ? (
        <p className="rq-note" dir="auto">
          {request.decision_note}
        </p>
      ) : null}
      {mine || decide || withdraw ? (
        <footer className="rq-actions">
          {mine ? <span className="rq-mine">{t('requests.mine')}</span> : null}
          {decide ? (
            <>
              <Button variant="primary" onClick={() => onAct('approve')}>
                {t('requests.approve')}
              </Button>
              <Button variant="secondary" onClick={() => onAct('reject')}>
                {t('requests.reject')}
              </Button>
            </>
          ) : null}
          {withdraw ? (
            <Button variant="quiet" onClick={() => onAct('withdraw')}>
              {t('requests.withdraw')}
            </Button>
          ) : null}
        </footer>
      ) : null}
    </article>
  );
}
