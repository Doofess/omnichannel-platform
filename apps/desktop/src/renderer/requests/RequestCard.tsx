import type { Temporal } from 'temporal-polyfill';
import type { CreditRequest } from '@omni/api-contract';
import { isOwn, mayDecide, mayWithdraw, requestAge, type RequestPowers } from '@omni/client-core/requests';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';
import { formatWhen } from '../inbox/api';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import type { ActingRole } from './api';
import './requests.css';

export type DecideMode = 'approve' | 'reject' | 'withdraw';

export const STATE_LABEL: Partial<Record<string, StringKey>> = {
  approved: 'requests.stateApproved',
  rejected: 'requests.stateRejected',
  withdrawn: 'requests.stateWithdrawn',
};

export function requestKindKey(request: CreditRequest): StringKey {
  return request.kind === 'free_workout'
    ? request.partner !== null
      ? 'requests.kindFreeCouples'
      : 'requests.kindFree'
    : 'requests.kindNoCharge';
}

/** The member's name, or both partners joined with a plus. */
export function requestName(request: CreditRequest): string {
  return request.partner !== null ? `${request.member.display_name} + ${request.partner.display_name}` : request.member.display_name;
}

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
  const kind = requestKindKey(request);
  const age = requestAge(request.created_at, now);
  const ageLong =
    age.unit === 'today' ? t('requests.ageToday') : age.unit === 'yesterday' ? t('requests.ageYesterday') : t('requests.ageDays', { n: age.n });
  const ageShort =
    age.unit === 'today'
      ? t('requests.ageTodayShort')
      : age.unit === 'yesterday'
        ? t('requests.ageYesterdayShort')
        : t('requests.ageDaysShort', { n: age.n });
  const decide = mayDecide(request, powers, ownStaffId);
  const withdraw = mayWithdraw(request, powers, ownStaffId, role);
  const mine = open && isOwn(request, ownStaffId);
  const stateKey = STATE_LABEL[request.state];
  const name = requestName(request);
  // One muted line: who asked, then (for a session credit return) the session it is about.
  const by = t('requests.by', { name: request.requested_by.display_name });
  const meta = request.appointment ? `${by} · ${t('requests.session', { when: formatWhen(request.appointment.starts_at, lang) })}` : by;

  return (
    <article className="rq-card" data-request={request.id} data-state={request.state}>
      <header className="rq-head">
        <h3 className="rq-kind">{t(kind)}</h3>
        {open ? (
          <span className="rq-age" role="img" aria-label={ageLong}>
            <span data-testid="request-age-icon" aria-hidden="true">
              <Icon name="hourglass-medium" size={16} />
            </span>
            <span aria-hidden="true">{ageShort}</span>
          </span>
        ) : stateKey ? (
          <span className="rq-state" data-state={request.state}>
            {t(stateKey)}
          </span>
        ) : null}
      </header>
      <div className="rq-who">
        <p className="rq-member">{name}</p>
        {decide ? (
          <div className="rq-decide">
            <IconButton icon="check" variant="primary" label={t('requests.approveFor', { name })} onClick={() => onAct('approve')} />
            <IconButton icon="x" label={t('requests.rejectFor', { name })} onClick={() => onAct('reject')} />
          </div>
        ) : null}
      </div>
      {/* Typed text stays as written (S11, D519): the line takes its direction from its own text, as a tour's cancel note does. */}
      <p className="rq-reason" dir="auto">
        {request.reason}
      </p>
      <p className="rq-meta">{meta}</p>
      {request.decided_by ? <p className="rq-meta">{t('requests.decidedBy', { name: request.decided_by.display_name })}</p> : null}
      {request.decision_note ? (
        <p className="rq-note" dir="auto">
          {request.decision_note}
        </p>
      ) : null}
      {mine || withdraw ? (
        <footer className="rq-actions">
          {mine ? <span className="rq-mine">{t('requests.mine')}</span> : null}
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
