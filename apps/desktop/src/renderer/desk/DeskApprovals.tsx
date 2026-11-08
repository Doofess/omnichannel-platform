import { useCallback, useEffect, useRef, useState } from 'react';
import type { DeskRequestItem } from '@omni/api-contract';
import type { StaffRole } from '../app/actingRole';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { formatWhen } from '../inbox/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Spinner } from '../ui/Spinner';
import { TextField } from '../ui/TextField';
import { approveDeskRequest, declineDeskRequest, listDeskRequests } from './api';

const LRI = '⁦';
const PDI = '⁩';

const REFERENCE_LENGTH = 6;
const isSignIn = (item: DeskRequestItem) => item.kind === 'sign_in';

type Choice = { item: DeskRequestItem; kind: 'approve' | 'decline' };

/** D201, D203. Receptionists and managers approve or decline people who could not receive a WhatsApp code, after the in-person ID check. */
export function DeskApprovals({ branchId, role }: { branchId: string; role: StaffRole }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  // The acting role goes on as it is: the desk opens to every role with members.desk_verify, and the server checks that header against /me (D335).
  const actingRole = role;
  const [items, setItems] = useState<DeskRequestItem[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const r = await listDeskRequests(branchId, actingRole);
    if (mine !== seq.current) return;
    setFailure(failureOf(r));
    if (r.ok) setItems(r.data.items);
  }, [branchId, actingRole]);

  useEffect(() => {
    void load();
    return () => {
      seq.current += 1;
    };
  }, [load]);

  const nameOf = (item: DeskRequestItem): string => {
    const named = (n: string) => n.trim() || t('desk.noName');
    if (item.member && item.staff && item.member.display_name !== item.staff.display_name)
      return `${named(item.member.display_name)} / ${named(item.staff.display_name)}`;
    const one = item.member ?? item.staff;
    return one ? named(one.display_name) : t('desk.noMatch');
  };

  return (
    <section className="desk-approvals" aria-labelledby="desk-approvals-h">
      <h2 id="desk-approvals-h" className="desk-heading">
        {t('desk.title')}
      </h2>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {items === null && !failure ? <Spinner /> : null}
      {items?.length === 0 ? <p className="desk-empty">{t('desk.empty')}</p> : null}
      <ul className="desk-requests">
        {items?.map((item) => (
          <li key={item.id} className="desk-request">
            <div className="desk-request-text">
              <span className="desk-request-name" dir="auto">
                {nameOf(item)}
              </span>
              <span className="desk-request-meta">
                {isSignIn(item) ? (
                  item.client ? <>{item.client === 'windows' ? t('desk.client.windows') : t('desk.client.android')} · </> : null
                ) : (
                  <>
                    <bdi dir="ltr">{item.reference}</bdi> ·{' '}
                  </>
                )}
                <bdi dir="ltr">{item.phone_e164}</bdi> · {formatWhen(item.requested_at, lang)}
              </span>
              {item.staff ? (
                <span className="desk-tag" data-testid={`desk-staff-badge-${item.id}`}>
                  {t('desk.staffBadge')}
                </span>
              ) : null}
            </div>
            <div className="desk-request-actions">
              <Button
                variant="primary"
                disabled={!item.member && !item.staff}
                data-testid={`desk-approve-${item.id}`}
                onClick={() => setChoice({ item, kind: 'approve' })}
              >
                {t('desk.approve')}
              </Button>
              <Button variant="secondary" data-testid={`desk-decline-${item.id}`} onClick={() => setChoice({ item, kind: 'decline' })}>
                {t('desk.decline')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {choice ? (
        <DecisionDialog
          key={`${choice.kind}:${choice.item.id}`}
          branchId={branchId}
          role={actingRole}
          choice={choice}
          name={nameOf(choice.item)}
          reload={load}
          onClose={() => setChoice(null)}
        />
      ) : null}
    </section>
  );
}

/** One approve or decline: the question, then one write. Both ids go back exactly as listed; the server refuses if either changed. */
function DecisionDialog({
  branchId,
  role,
  choice,
  name,
  reload,
  onClose,
}: {
  branchId: string;
  role: StaffRole;
  choice: Choice;
  name: string;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const { item, kind } = choice;
  // The request was answered or changed under us: the list is read again, and this question is over. A new pick opens a new one.
  const [stale, setStale] = useState(false);
  // A sign-in request is approved only with the reference typed from the person's screen; the list never shows it.
  const typedRef = isSignIn(item);
  const [reference, setReference] = useState('');
  const { submit, pending, failure } = useSubmit<null, unknown>((_b, m) =>
    kind === 'approve'
      ? approveDeskRequest(
          branchId,
          item.id,
          { member_id: item.member?.id ?? null, staff_id: item.staff?.id ?? null, ...(typedRef ? { reference } : {}) },
          role,
          m,
        )
      : declineDeskRequest(branchId, item.id, role, m),
  );
  const confirm = async () => {
    const r = await submit(null);
    if (!r) return;
    const closed = !r.ok && 'problem' in r && (r.problem.code === 'VERSION_CONFLICT' || r.problem.code === 'DESK_REQUEST_CLOSED');
    // Another desk got there first, or the request was withdrawn: the list is stale, so read it again.
    if (closed) setStale(true);
    if (r.ok || closed) await reload();
    if (r.ok) onClose();
  };
  return (
    <ConfirmDialog
      open
      title={kind === 'approve' ? t('desk.approve') : t('desk.decline')}
      body={
        kind !== 'approve' ? (
          t('desk.confirmDecline')
        ) : typedRef ? (
          <>
            <p>{t('desk.confirmSignIn', { name })}</p>
            <TextField
              label={t('desk.referenceField')}
              value={reference}
              maxLength={REFERENCE_LENGTH}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setReference(e.target.value.replace(/[^0-9A-Fa-f]/g, '').slice(0, REFERENCE_LENGTH))}
            />
          </>
        ) : (
          t('desk.confirmApprove', { name, reference: `${LRI}${item.reference}${PDI}` })
        )
      }
      confirmLabel={t('common.continue')}
      confirmDisabled={stale || (kind === 'approve' && typedRef && reference.length !== REFERENCE_LENGTH)}
      onConfirm={() => void confirm()}
      pending={pending}
      failure={failure}
      onClose={onClose}
    />
  );
}
