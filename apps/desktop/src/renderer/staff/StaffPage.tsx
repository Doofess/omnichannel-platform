import type { StringKey } from '@omni/strings';
import { formatPhone } from '@omni/client-core';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { StaffRow } from '@omni/api-contract';
import { mayRemove, outranks, sortRoles } from '@omni/client-core/staff';
import { failureOf, useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import { useFeedback } from '../ui/FeedbackDialog';
import { Spinner } from '../ui/Spinner';
import { staffList, type ActingRole, type BridgeResult } from './api';
import { EditNamesDialog } from '../members/EditNamesDialog';
import { StaffWindow, type StaffMode } from './StaffWindow';
import './staff.css';
import { TitleIcon } from '../ui/TitleIcon';

/**
 * The Staff section (D332-D334): the branch's staff by staff number, with Add above the list and Change roles and Remove from
 * branch on each row the acting role outranks (ruling 7). The own row has no Remove, which the server would refuse. The
 * section shows only to a role holding staff.admin; the page itself does not look at role names.
 */
export function StaffPage({ branchId, role, ownStaffId }: { branchId: string; role: ActingRole; ownStaffId: string | undefined }) {
  const { t, tAbout } = useLocale();
  const { success } = useFeedback();
  const failureText = useFailureText();
  const [acting, setActing] = useState<{ mode: StaffMode; row?: StaffRow } | null>(null);
  const [namesFor, setNamesFor] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['staff', branchId, role],
    retry: false,
    queryFn: async () => {
      const r = await staffList(branchId, role);
      if (!r.ok) throw r;
      return r.data.staff;
    },
  });
  const failure = q.isError ? (failureOf(q.error as unknown as BridgeResult<unknown>) ?? { kind: 'other' as const }) : null;
  const rows = q.data ?? [];
  // The row as the page last read it, so a press after a VERSION_CONFLICT sends the new version; a row that left the list closes the window.
  const namesRow = namesFor ? rows.find((r) => r.staff_id === namesFor) : undefined;
  const reload = async (): Promise<StaffRow[]> => (await q.refetch()).data ?? q.data ?? [];

  return (
    <section className="st" aria-labelledby="st-title">
      <div className="st-head">
        <h1 id="st-title" className="st-title page-title">
          <TitleIcon name="user-circle-gear" />
          {t('staff.title')}
        </h1>
        {q.data !== undefined ? (
          <Button variant="primary" icon="add" data-testid="staff-add" onClick={() => setActing({ mode: 'add' })}>
            {t('staff.add')}
          </Button>
        ) : null}
      </div>
      {failure ? (
        <>
          <Banner tone="danger">{failureText(failure)}</Banner>
          <div>
            <Button variant="secondary" onClick={() => void q.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        </>
      ) : null}
      {!failure && q.data === undefined ? <Spinner /> : null}
      {q.data !== undefined && rows.length === 0 ? <p className="st-empty">{t('staff.empty')}</p> : null}
      {rows.length > 0 ? (
        <ul className="st-list">
          {rows.map((s) => {
            const own = s.staff_id === ownStaffId;
            const editable = !outranks(s.roles, role);
            return (
              <li key={s.staff_id} className="st-row" data-staff={s.staff_id}>
                <div className="st-main">
                  <div className="st-name-row">
                    <p className="st-name">
                      <span className="st-num">{t('staff.number', { number: s.staff_number })}</span> {s.display_name}
                      {own ? <span className="st-you"> {t('staff.you')}</span> : null}
                    </p>
                    {editable ? <EditButton label={t('details.edit')} data-testid="staff-names" onClick={() => setNamesFor(s.staff_id)} /> : null}
                  </div>
                  <div className="st-name-row">
                    <p className="st-meta">
                      {sortRoles(s.roles)
                        .map((r) => tAbout(null, `account.role.${r}` as StringKey))
                        .join(' · ')}
                      {s.state === 'invited' ? <span className="st-invited"> · {t('staff.invited')}</span> : null}
                    </p>
                    {editable ? <EditButton label={t('staff.changeRoles')} data-testid="staff-roles" onClick={() => setActing({ mode: 'roles', row: s })} /> : null}
                  </div>
                  {s.phone_e164 ? (
                    <bdi dir="ltr" className="st-phone">
                      {formatPhone(s.phone_e164)}
                    </bdi>
                  ) : null}
                </div>
                {editable ? (
                  <span className="st-actions">
                    {own || !mayRemove(s.roles, role) ? null : (
                      <Button variant="quiet" data-testid="staff-remove" onClick={() => setActing({ mode: 'remove', row: s })}>
                        {t('staff.remove')}
                      </Button>
                    )}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {namesRow ? (
        <EditNamesDialog
          branchId={branchId}
          role={role}
          subject={{ kind: 'staff', row: namesRow }}
          onConflict={() => void q.refetch()}
          onClose={() => setNamesFor(null)}
          onDone={() => {
            setNamesFor(null);
            success(t('feedback.names'));
            void q.refetch();
          }}
        />
      ) : null}
      {acting ? (
        <StaffWindow
          branchId={branchId}
          role={role}
          mode={acting.mode}
          {...(acting.row ? { row: acting.row } : {})}
          onStale={reload}
          onClose={() => setActing(null)}
          onDone={(text) => {
            setActing(null);
            success(text);
            void q.refetch();
          }}
        />
      ) : null}
    </section>
  );
}
