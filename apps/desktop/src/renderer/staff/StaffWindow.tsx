import type { StringKey } from '@omni/strings';
import { checkNameParts, formatPhone, joinName, shownName, todayLocal, type NamePartsCheck, type NamePartsInput, type PartKey } from '@omni/client-core';
import { useRef, useState } from 'react';
import { START_DATE_MIN, isStartDate, latestStartDate, type CreateStaffBody, type StaffRolesBody, type StaffRow } from '@omni/api-contract';
import { grantableRoles, roleDiff, sortRoles } from '@omni/client-core/staff';
import { normalizePhone } from '../auth/support';
import { answerMayBeLost, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { DateField } from '../ui/GenderBirthFields';
import { NameFields } from '../ui/NameFields';
import { TextArea } from '../ui/TextArea';
import { PhoneField } from '../ui/PhoneField';
import { changeStaffRoles, createStaff, type ActingRole } from './api';
import { ClientMoveDialog, clientToMove, type MoveClient } from './ClientMoveDialog';
import { RoleChips } from './RoleChips';
import '../appointments/appointments.css';
import './staff.css';

export type StaffMode = 'add' | 'roles';

export type StaffWindowProps = {
  branchId: string;
  role: ActingRole;
  mode: StaffMode;
  /** The row as last read; roles only. */
  row?: StaffRow;
  /** Reads the list again and returns it, so the window can find its row again (VERSION_CONFLICT, NOT_FOUND, refusals). */
  onStale: () => Promise<StaffRow[]>;
  /** The write went through: the text for the feedback window. The page closes this window and reloads the list. */
  onDone: (text: string) => void;
  onClose: () => void;
};


type Body = CreateStaffBody | StaffRolesBody;

const GONE: Failure = { kind: 'problem', code: 'NOT_FOUND', problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } };
const PHONE_BAD: Failure = { kind: 'problem', code: 'PHONE_INVALID', problem: { status: 400, code: 'PHONE_INVALID', fieldErrors: [] } };
/** The answers after which this window can no longer succeed: the error stays, Confirm turns off and the list reloads. */
const DEAD = ['ROLE_GRANT_FORBIDDEN', 'LAST_OWN_MANAGER_ROLE', 'NOT_FOUND'];

/**
 * The centred window that adds a staff member, changes their roles (D332-D334, D278): a form,
 * then a confirmation step, then the send. Changing roles carries a required reason and the version as last read. After a
 * VERSION_CONFLICT the list is read again; if the row is still there, the window takes its roles and version and goes back to
 * the form, and the next Confirm sends under a new key. A dropped connection retried with the same body keeps its key.
 */
export function StaffWindow({ branchId, role, mode, row, onStale, onDone, onClose }: StaffWindowProps) {
  const { t, tAbout, lang } = useLocale();
  const failureText = useFailureText();
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [nameParts, setNameParts] = useState<NamePartsInput>({ firstHe: '', lastHe: '', firstEn: '', lastEn: '' });
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [startedOn, setStartedOn] = useState('');
  // A half-typed date reads '' but is not an empty field: it is invalid, not missing.
  const [startPartial, setStartPartial] = useState(false);
  const [cur, setCur] = useState<StaffRow | null>(row ?? null);
  const [selected, setSelected] = useState<string[]>(() => (mode === 'roles' ? sortRoles(row?.roles ?? []) : []));
  const [nameShown, setNameShown] = useState<NamePartsCheck | null>(null);
  const [phoneError, setPhoneError] = useState(false);
  const [startError, setStartError] = useState<StringKey | null>(null);
  const [rolesError, setRolesError] = useState(false);
  const [reasonError, setReasonError] = useState(false);
  const [dead, setDead] = useState(false);
  const [forced, setForced] = useState<Failure | null>(null);
  // D500: the live client whose card this write would hide; the confirmation shows until the person moves it or cancels.
  const [move, setMove] = useState<MoveClient | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  const grantable: string[] = grantableRoles(role);
  const held = cur?.roles ?? [];
  // Held roles the actor may not grant show as locked chips (ruling 7).
  const locked = mode === 'roles' ? held.filter((r) => !grantable.includes(r)) : [];
  const shown = sortRoles(mode === 'roles' ? [...new Set([...grantable, ...held])] : grantable);
  const e164 = normalizePhone(phone.trim());
  // D466: a name is optional, but a language that has any part needs both (D542): need 'none'.
  const names = checkNameParts(nameParts, undefined, 'none');
  const fullHe = joinName(names.first_name_he, names.last_name_he);
  const fullEn = joinName(names.first_name_en, names.last_name_en);
  const trimmedReason = reason.trim();
  const diff = roleDiff(held, selected);
  const unchanged = mode === 'roles' && diff.add.length + diff.remove.length === 0;
  const rolesText = (rs: readonly string[]) => sortRoles(rs).map((r) => tAbout(null, `account.role.${r}` as StringKey)).join(' · ');

  const { submit, pending, failure, reset } = useSubmit<Body, StaffRow>(async (body, m) => {
    const r =
      mode === 'add'
        ? await createStaff(branchId, body as CreateStaffBody, role, m)
        : await changeStaffRoles(branchId, row!.staff_id, body as StaffRolesBody, role, m);
    const code = !r.ok && 'problem' in r ? r.problem.code : null;
    const toMove = clientToMove(r);
    if (toMove) {
      setMove(toMove);
    } else if (code === 'PHONE_INVALID' || code === 'STAFF_PHONE_TAKEN' || code === 'PHONE_IS_CLIENT' || code === 'CLIENT_LINKED_TO_PARTNER') {
      setStep('form');
    } else if (code !== null && DEAD.includes(code)) {
      setDead(true);
      await stale.current();
    } else if (mode !== 'add' && code === 'VERSION_CONFLICT') {
      const found = (await stale.current()).find((s) => s.staff_id === row!.staff_id) ?? null;
      setCur(found);
      if (found) {
        setSelected(sortRoles(found.roles));
        setStep('form');
      } else {
        setDead(true);
        setForced(GONE);
      }
    }
    return r;
  });

  const shownFailure = forced ?? failure;
  const failureLine = shownFailure ? failureText(shownFailure) : null;

  const next = () => {
    if (mode === 'add') {
      // D466: a staff member is added with the phone and the roles; a name is optional, and one that is typed needs both parts in their letters.
      const badName = !names.ok;
      const badPhone = e164 === null;
      const badRoles = selected.length === 0;
      // D510: the start date is required; it is checked with the shared rule in Asia/Jerusalem.
      const start = startedOn.trim();
      const startBad: StringKey | null = startPartial ? 'staff.startedOnInvalid' : start === '' ? 'staff.startedOnMissing' : isStartDate(start, todayLocal().toString()) ? null : 'staff.startedOnInvalid';
      setStartError(startBad);
      setNameShown(names);
      setPhoneError(badPhone);
      setRolesError(badRoles);
      if (badName || badPhone || startBad !== null || badRoles) return;
    } else {
      setReasonError(!trimmedReason);
      if (!trimmedReason) reasonRef.current?.focus();
      if (!trimmedReason || unchanged) return;
    }
    reset();
    setForced(null);
    setStep('confirm');
  };
  const back = () => {
    reset();
    setForced(null);
    setStep('form');
  };
  const confirm = async (moveClient = false) => {
    if (dead || (mode !== 'add' && cur === null)) return;
    const body: Body =
      mode === 'add'
        ? {
            ...(names.first_name_he !== null ? { first_name_he: names.first_name_he } : {}),
            ...(names.last_name_he !== null ? { last_name_he: names.last_name_he } : {}),
            ...(names.first_name_en !== null ? { first_name_en: names.first_name_en } : {}),
            ...(names.last_name_en !== null ? { last_name_en: names.last_name_en } : {}),
            phone_e164: e164!,
            started_on: startedOn.trim(),
            roles: sortRoles(selected) as CreateStaffBody['roles'],
            ...(moveClient ? { move_client: true } : {}),
          }
        : { add: diff.add, remove: diff.remove, reason: trimmedReason, expected_version: cur!.version, ...(moveClient ? { move_client: true } : {}) };
    const r = await submit(body);
    if (r?.ok) onDone(t(mode === 'add' ? 'feedback.staffAdded' : 'feedback.staffRolesChanged'));
    // An answer that decided the write shows in the window below, which has its own banner for it. One that may be lost keeps
    // the move dialog open, so Move to staff resends the same body under the same key.
    else if (r && moveClient && !answerMayBeLost(r)) setMove(null);
  };
  // Cancelling the move goes back to the form with everything as typed; nothing was written.
  const cancelMove = () => {
    setMove(null);
    reset();
    setStep('form');
  };
  const close = () => {
    reset();
    onClose();
  };
  const toggle = (r: string) => {
    setRolesError(false);
    setSelected((s) => (s.includes(r) ? s.filter((x) => x !== r) : [...s, r]));
  };

  const person = (cur ?? row)?.display_name ?? '';
  const title = t(mode === 'add' ? 'staff.addTitle' : 'staff.rolesTitle');
  const summary =
    mode === 'add'
      ? t('staff.confirmAdd', { name: shownName(fullHe, fullEn, lang) || t('person.noName'), phone: e164 ? formatPhone(e164) : phone, roles: rolesText(selected) })
      : '';

  if (move) {
    return (
      <ClientMoveDialog
        client={move}
        pending={pending}
        error={shownFailure && !(shownFailure.kind === 'problem' && shownFailure.code === 'CLIENT_MOVE_CONFIRMATION_REQUIRED') ? failureLine : null}
        onClose={cancelMove}
        onConfirm={() => void confirm(true)}
      />
    );
  }

  return (
    <Dialog
      open
      title={title}
      onClose={close}
      closeDisabled={pending}
      actions={
        step === 'form' ? (
          <>
            <Button variant="quiet" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" disabled={unchanged} onClick={next}>
              {t('common.continue')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={back} disabled={pending}>
              {t('common.back')}
            </Button>
            <Button variant="primary" busy={pending} disabled={dead || (mode !== 'add' && cur === null)} onClick={() => void confirm()}>
              {t('staff.confirm')}
            </Button>
          </>
        )
      }
    >
      <div className="book-form">
        {failureLine ? <Banner tone="danger">{failureLine}</Banner> : null}
        {step === 'confirm' ? (
          <div className="st-summary" data-step="confirm">
            {summary ? <p>{summary}</p> : null}
            {mode === 'add' ? (
              <p data-testid="staff-names">{t('names.confirm', { he: fullHe ?? t('names.none'), en: fullEn ?? t('names.none') })}</p>
            ) : null}
            {mode === 'roles' ? (
              <>
                <p className="st-person">{person}</p>
                {diff.add.length > 0 ? <p>{t('staff.added', { roles: rolesText(diff.add) })}</p> : null}
                {diff.remove.length > 0 ? <p>{t('staff.removed', { roles: rolesText(diff.remove) })}</p> : null}
              </>
            ) : null}
          </div>
        ) : (
          <>
            {mode === 'add' ? (
              <>
                <NameFields
                  testIdPrefix="staff-name"
                  value={nameParts}
                  onChange={(k: PartKey, v: string) => (setNameParts((cur) => ({ ...cur, [k]: v })), setNameShown(null))}
                  shown={nameShown}
                  hint={false}
                />
                <PhoneField
                  label={t('staff.phone')}
                  required
                  autoComplete="off"
                  inputMode="tel"
                  value={phone}
                  onValueChange={(held) => {
                    setPhone(held);
                    setPhoneError(false);
                  }}
                  {...(phoneError ? { error: failureText(PHONE_BAD) } : {})}
                />
                <DateField
                  label={t('staff.startedOn')}
                  testId="staff-started-on"
                  required
                  min={START_DATE_MIN}
                  max={latestStartDate(todayLocal().toString())}
                  value={startedOn}
                  onChange={(v, incomplete) => (setStartedOn(v), setStartPartial(incomplete), setStartError(null))}
                  error={startError}
                />
              </>
            ) : (
              <p className="st-person">{person}</p>
            )}
            <RoleChips required label={t('staff.roles')} shown={shown} selected={selected} locked={locked} onToggle={toggle} />
            {mode === 'add' && rolesError ? <p className="field-error">{t('staff.rolesRequired')}</p> : null}
            {mode !== 'add' ? (
              <TextArea
                ref={reasonRef}
                label={t('staff.reason')}
                value={reason}
                required
                onChange={(v) => {
                  setReason(v);
                  if (v.trim()) setReasonError(false);
                }}
                {...(reasonError ? { error: t('common.reasonRequired') } : {})}
              />
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
