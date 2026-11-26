import type { StringKey } from '@omni/strings';
import { formatPhone, todayLocal } from '@omni/client-core';
import { tenure } from '@omni/client-core/details';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SetStaffAccessBody, StaffRow } from '@omni/api-contract';
import { mayRemove, outranks, sortRoles } from '@omni/client-core/staff';
import { failureOf, useFailureText } from '../app/failure';
import { useSubmit } from '../app/useSubmit';
import { useLocale } from '../app/Providers';
import { useExpiryReload } from '../branch/useBranch';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { EditButton } from '../ui/EditButton';
import { Avatar } from '../ui/Avatar';
import { useFeedback } from '../ui/FeedbackDialog';
import { RemoteImage } from '../ui/RemoteImage';
import { RoleLine } from '../ui/RoleWord';
import { Spinner } from '../ui/Spinner';
import { Switch } from '../ui/Switch';
import { setStaffAccess, staffFutureAppointments, staffList, type ActingRole, type BridgeResult } from './api';
import { AccessOffDialog } from './AccessOffDialog';
import { ClientMoveDialog, clientToMove, type MoveClient } from './ClientMoveDialog';
import { usePersonForm } from '../members/usePersonForm';
import { SessionsRevokeDialog } from './SessionsRevokeDialog';
import { PhoneChangeDialog } from './PhoneChangeDialog';
import { StaffPanel } from './StaffPanel';
import { StaffWindow, type StaffMode } from './StaffWindow';
import { tenureText } from './tenure';
import './staff.css';
import { TitleIcon } from '../ui/TitleIcon';

/**
 * The Staff section (D332-D334): the branch's staff by staff number (inactive people last, greyed with a tag, D499), with Add
 * above the list and Change roles on each row the acting role outranks (ruling 7). A role holding staff.access (`mayAccess`)
 * also gets the access switch on a row it may grant every role of; the own row has none, which the server would refuse.
 * The section shows only to a role holding staff.admin; the page itself does not look at role names.
 */
export function StaffPage({
  branchId,
  role,
  ownStaffId,
  mayAccess = false,
  maySignOut = false,
  mayRecover = false,
}: {
  branchId: string;
  role: ActingRole;
  ownStaffId: string | undefined;
  mayAccess?: boolean;
  /** staff.sessions_revoke: the sign-out of all devices shows in edit mode (S06). */
  maySignOut?: boolean;
  /** accounts.recover: another person's phone number is a field in edit mode (S07, D513). */
  mayRecover?: boolean;
}) {
  const { t, tAbout } = useLocale();
  const { success } = useFeedback();
  const failureText = useFailureText();
  const [acting, setActing] = useState<{ mode: StaffMode; row?: StaffRow } | null>(null);
  // Edit mode of the open card (S06): the row being edited and the question before a changed draft is dropped. The draft itself
  // lives in `form`, here and not in the panel, so a list read again keeps it.
  const [editId, setEditId] = useState<string | null>(null);
  const [discard, setDiscard] = useState<{ then: () => void } | null>(null);
  const [revokeFor, setRevokeFor] = useState<StaffRow | null>(null);
  // Turning off asks first: the row and the count of future appointments (null when the count did not load).
  const [offFor, setOffFor] = useState<{ row: StaffRow; count: number | null } | null>(null);
  // D500: turning access on answered that the person's number is a live client of the branch; the move waits for a confirmation.
  const [moveFor, setMoveFor] = useState<{ row: StaffRow; client: MoveClient } | null>(null);
  // The row whose count is being read, so its switch cannot be pressed twice.
  const [loadingFor, setLoadingFor] = useState<string | null>(null);
  // The one row whose card is open (S06, D512); every row opens, one with no control for this viewer read-only.
  const [openId, setOpenId] = useState<string | null>(null);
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
  const openRowId = openId !== null && rows.some((r) => r.staff_id === openId) ? openId : null;
  // A person who left the list after a reload closes the card for good, so coming back later does not reopen it.
  useEffect(() => {
    if (q.data !== undefined && openId !== null && openRowId === null) setOpenId(null);
  }, [q.data, openId, openRowId]);
  const today = todayLocal().toString();
  // A picture whose link ran out reads the list again for fresh links: once for all the pictures, and not again within the
  // cooldown, so links that stay bad cannot make the page read in a loop.
  const photoExpired = useExpiryReload(() => void q.refetch());
  // The row in edit mode as the page last read it, so a press sends its version at that moment. Edit mode ends when the person
  // left the list, the card was closed, or the person now outranks the viewer (the card then stays open, read-only).
  const found = editId !== null ? rows.find((r) => r.staff_id === editId) : undefined;
  const editRow = found !== undefined && openRowId === editId && !outranks(found.roles, role) ? found : undefined;
  useEffect(() => {
    if (q.data !== undefined && editId !== null && editRow === undefined) endEdit();
  }, [q.data, editId, editRow]);
  /** Edit mode ends and the discard question closes with it: a save that went through while the question was open must not leave it over the read view. The question's own answer closes it itself. */
  const endEdit = () => {
    setEditId(null);
    setDiscard(null);
  };
  const ownEdit = editRow !== undefined && editRow.staff_id === ownStaffId;
  const form = usePersonForm({
    branchId,
    role,
    subject: editRow ? { kind: 'staff', row: editRow } : null,
    contact: editRow !== undefined && !ownEdit,
    canPhone: mayRecover && editRow !== undefined && !ownEdit,
    onConflict: () => void q.refetch(),
    onRefused: () => void q.refetch(),
    onDone: (done) => {
      endEdit();
      // A saved number tells the manager what the person must do next.
      success(done?.phone ? t('recovery.done', { name: editRow?.display_name ?? '' }) : t('staff.detailsSaved'));
      void q.refetch();
    },
    onNothing: endEdit,
  });
  /** Leaves what the viewer asked for; with a changed draft the question comes first, and "discard" does the asked thing. */
  const leaveEdit = (then: () => void) => {
    if (editRow !== undefined && form.dirty) setDiscard({ then });
    else {
      endEdit();
      then();
    }
  };
  const reload = async (): Promise<StaffRow[]> => (await q.refetch()).data ?? q.data ?? [];
  const windowOpen = acting !== null || offFor !== null || moveFor !== null || revokeFor !== null || discard !== null;
  // Escape leaves edit mode, but a window's own Escape only closes that window.
  useEffect(() => {
    if (editRow === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || windowOpen || document.querySelector('dialog[open]') !== null) return;
      leaveEdit(() => {});
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // One write per press; a VERSION_CONFLICT reads the list again and closes the window, so the next press sends the new version.
  const access = useSubmit<{ row: StaffRow; body: SetStaffAccessBody }, StaffRow>(async ({ row, body }, m) => {
    const r = await setStaffAccess(branchId, row.staff_id, body, role, m);
    if (r.ok || ('problem' in r && r.problem.code === 'VERSION_CONFLICT')) {
      setOffFor(null);
      setMoveFor(null);
    }
    const toMove = clientToMove(r);
    if (toMove) setMoveFor({ row, client: toMove });
    void q.refetch();
    return r;
  });
  const accessFailure = access.failure ? failureText(access.failure) : null;
  const closeOff = () => {
    access.reset();
    setOffFor(null);
  };
  const closeMove = () => {
    access.reset();
    setMoveFor(null);
  };
  // The answer that opened the confirmation is not an error to show.
  const moveError = access.failure && !(access.failure.kind === 'problem' && access.failure.code === 'CLIENT_MOVE_CONFIRMATION_REQUIRED') ? accessFailure : null;
  const onSwitch = async (row: StaffRow, next: boolean) => {
    access.reset();
    if (next) {
      await access.submit({ row, body: { access: 'on', expected_version: row.version } });
      return;
    }
    setLoadingFor(row.staff_id);
    const r = await staffFutureAppointments(branchId, row.staff_id, role);
    setLoadingFor(null);
    setOffFor({ row, count: r.ok ? r.data.count : null });
  };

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
      {accessFailure && !offFor && !moveFor ? <Banner tone="danger">{accessFailure}</Banner> : null}
      {!failure && q.data === undefined ? <Spinner /> : null}
      {q.data !== undefined && rows.length === 0 ? <p className="st-empty">{t('staff.empty')}</p> : null}
      {rows.length > 0 ? (
        <ul className="st-list">
          {rows.map((s) => {
            const own = s.staff_id === ownStaffId;
            const editable = !outranks(s.roles, role);
            const isOff = s.access === 'off';
            const isOpen = openRowId === s.staff_id;
            const openSectionId = `st-open-${s.staff_id}`;
            const tenureLine = tenureText(tenure(s.started_on, today), t) ?? undefined;
            const body = (
              <>
                <span className="st-main">
                  <span className="st-name">
                    <span className="st-num">{t('staff.number', { number: s.staff_number })}</span> {s.display_name}
                    {own ? <span className="st-you"> {t('staff.you')}</span> : null}
                    {isOff ? (
                      <span className="st-off-tag" data-testid="staff-off-tag">
                        {t('staff.access.offTag')}
                      </span>
                    ) : null}
                  </span>
                  <span className="st-meta">
                    <RoleLine roles={sortRoles(s.roles)} word={(r) => tAbout(null, `account.role.${r}` as StringKey)} trailing={tenureLine} />
                  </span>
                  {s.phone_e164 || s.phone_verified === false ? (
                    <span className="st-phone-line">
                      {s.phone_e164 ? (
                        <bdi dir="ltr" className="st-phone">
                          {formatPhone(s.phone_e164)}
                        </bdi>
                      ) : null}
                      {s.phone_verified === false ? (
                        <span className="st-unverified" data-testid="staff-unverified">
                          {t('staff.unverified')}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
                {/* D432: kept on the PC unless the card or the picture is hidden. */}
                <span className="st-photo">
                  <RemoteImage
                    media={s.photo ?? null}
                    variant="small"
                    keep={s.photo_hidden !== true}
                    alt=""
                    fallback={<Avatar name={s.display_name} size={40} />}
                    onExpired={photoExpired}
                  />
                </span>
              </>
            );
            return (
              <li key={s.staff_id} className={`st-row${isOff ? ' st-off' : ''}${isOpen ? ' st-open' : ''}`} data-staff={s.staff_id}>
                {isOpen ? (
                  <StaffPanel
                    row={s}
                    own={own}
                    canEdit={editable}
                    today={today}
                    id={openSectionId}
                    onCollapse={() => leaveEdit(() => setOpenId(null))}
                    onEdit={() => {
                      form.restart({ kind: 'staff', row: s });
                      setEditId(s.staff_id);
                    }}
                    onPhotoExpired={photoExpired}
                    edit={
                      editRow?.staff_id === s.staff_id
                        ? {
                            form,
                            contact: !own,
                            canPhone: mayRecover && !own,
                            failure: form.failure ? failureText(form.failure) : null,
                            phoneError: form.phoneError ? failureText(form.phoneError) : null,
                            // Each takes effect when confirmed in its own window; none on the viewer's own row.
                            rolesControl: own ? null : <EditButton label={t('staff.changeRoles')} data-testid="staff-roles" onClick={() => setActing({ mode: 'roles', row: s })} />,
                            accessControl:
                              mayAccess && !own && mayRemove(s.roles, role) ? (
                                <span className="st-actions">
                                  <Switch
                                    testId="staff-access"
                                    checked={!isOff}
                                    disabled={access.pending || loadingFor === s.staff_id}
                                    onChange={(next) => void onSwitch(s, next)}
                                  >
                                    {t('staff.access.label')}
                                  </Switch>
                                </span>
                              ) : null,
                            signOutControl:
                              maySignOut && !own ? (
                                <Button variant="secondary" data-testid="staff-revoke-sessions" onClick={() => setRevokeFor(s)}>
                                  {t('sessions.revoke')}
                                </Button>
                              ) : null,
                            onSave: () => void form.confirm(),
                            onCancel: () => leaveEdit(() => {}),
                          }
                        : null
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className="st-row-head st-row-head-button"
                    data-testid="staff-row-head"
                    aria-expanded={false}
                    onClick={() => leaveEdit(() => setOpenId(s.staff_id))}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {discard ? (
        <Dialog
          open
          title={t('staff.discard.title')}
          onClose={() => setDiscard(null)}
          showClose={false}
          actions={
            <>
              <Button variant="quiet" data-testid="staff-discard-keep" onClick={() => setDiscard(null)}>
                {t('staff.discard.keep')}
              </Button>
              <Button variant="danger" data-testid="staff-discard-confirm" onClick={() => {
                const { then } = discard;
                setDiscard(null);
                setEditId(null);
                then();
              }}>
                {t('staff.discard.confirm')}
              </Button>
            </>
          }
        >
          <div data-testid="staff-discard" />
        </Dialog>
      ) : null}
      {form.question ? (
        <PhoneChangeDialog name={editRow?.display_name ?? ''} pending={form.pending} onConfirm={() => void form.answerQuestion()} onClose={form.cancelQuestion} />
      ) : null}
      {revokeFor ? (
        <SessionsRevokeDialog branchId={branchId} role={role} staffId={revokeFor.staff_id} name={revokeFor.display_name} onClose={() => setRevokeFor(null)} />
      ) : null}
      {offFor ? (
        <AccessOffDialog
          name={offFor.row.display_name}
          count={offFor.count}
          pending={access.pending}
          error={accessFailure}
          onClose={closeOff}
          onConfirm={() => void access.submit({ row: offFor.row, body: { access: 'off', expected_version: offFor.row.version } })}
        />
      ) : null}
      {moveFor ? (
        <ClientMoveDialog
          client={moveFor.client}
          pending={access.pending}
          error={moveError}
          onClose={closeMove}
          onConfirm={() => void access.submit({ row: moveFor.row, body: { access: 'on', expected_version: moveFor.row.version, move_client: true } })}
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
