import type { StringKey } from '@omni/strings';
import { checkNames, formatPhone, shownName, type NameCheck } from '@omni/client-core';
import { useRef, useState } from 'react';
import type { CreateStaffBody, DeactivateStaffBody, StaffRolesBody, StaffRow } from '@omni/api-contract';
import { grantableRoles, roleDiff, sortRoles } from '@omni/client-core/staff';
import { normalizePhone } from '../auth/support';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { NameFields } from '../ui/NameFields';
import { TextArea } from '../ui/TextArea';
import { TextField } from '../ui/TextField';
import { changeStaffRoles, createStaff, deactivateStaff, type ActingRole } from './api';
import { RoleChips } from './RoleChips';
import '../appointments/appointments.css';
import './staff.css';

export type StaffMode = 'add' | 'roles' | 'remove';

export type StaffWindowProps = {
  branchId: string;
  role: ActingRole;
  mode: StaffMode;
  /** The row as last read; roles and remove only. */
  row?: StaffRow;
  /** Reads the list again and returns it, so the window can find its row again (VERSION_CONFLICT, NOT_FOUND, refusals). */
  onStale: () => Promise<StaffRow[]>;
  /** The write went through: the text for the feedback window. The page closes this window and reloads the list. */
  onDone: (text: string) => void;
  onClose: () => void;
};

const FORMS = [
  ['masculine', 'account.form.masculine'],
  ['feminine', 'account.form.feminine'],
  ['prefer_not_to_say', 'account.form.preferNotToSay'],
] as const;
type Form = (typeof FORMS)[number][0];

type Body = CreateStaffBody | StaffRolesBody | DeactivateStaffBody;

const GONE: Failure = { kind: 'problem', code: 'NOT_FOUND', problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } };
const PHONE_BAD: Failure = { kind: 'problem', code: 'PHONE_INVALID', problem: { status: 400, code: 'PHONE_INVALID', fieldErrors: [] } };
/** The answers after which this window can no longer succeed: the error stays, Confirm turns off and the list reloads. */
const DEAD = ['ROLE_GRANT_FORBIDDEN', 'LAST_OWN_MANAGER_ROLE', 'NOT_FOUND'];

/**
 * The centred window that adds a staff member, changes their roles or removes them from the branch (D332-D334, D278): a form,
 * then a confirmation step, then the send. Change and remove carry a required reason and the version as last read. After a
 * VERSION_CONFLICT the list is read again; if the row is still there, the window takes its roles and version and goes back to
 * the form, and the next Confirm sends under a new key. A dropped connection retried with the same body keeps its key.
 */
export function StaffWindow({ branchId, role, mode, row, onStale, onDone, onClose }: StaffWindowProps) {
  const { t, tAbout, lang } = useLocale();
  const failureText = useFailureText();
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [nameHe, setNameHe] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [phone, setPhone] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [reason, setReason] = useState('');
  const [cur, setCur] = useState<StaffRow | null>(row ?? null);
  const [selected, setSelected] = useState<string[]>(() => (mode === 'roles' ? sortRoles(row?.roles ?? []) : []));
  const [nameShown, setNameShown] = useState<NameCheck | null>(null);
  const [phoneError, setPhoneError] = useState(false);
  const [rolesError, setRolesError] = useState(false);
  const [reasonError, setReasonError] = useState(false);
  const [dead, setDead] = useState(false);
  const [forced, setForced] = useState<Failure | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  const grantable: string[] = grantableRoles(role);
  const held = cur?.roles ?? [];
  // Held roles the actor may not grant show as locked chips (ruling 7).
  const locked = mode === 'roles' ? held.filter((r) => !grantable.includes(r)) : [];
  const shown = sortRoles(mode === 'roles' ? [...new Set([...grantable, ...held])] : grantable);
  const e164 = normalizePhone(phone.trim());
  const names = checkNames({ he: nameHe, en: nameEn });
  const trimmedReason = reason.trim();
  const diff = roleDiff(held, selected);
  const unchanged = mode === 'roles' && diff.add.length + diff.remove.length === 0;
  const rolesText = (rs: readonly string[]) => sortRoles(rs).map((r) => tAbout(null, `account.role.${r}` as StringKey)).join(' · ');

  const { submit, pending, failure, reset } = useSubmit<Body, StaffRow>(async (body, m) => {
    const r =
      mode === 'add'
        ? await createStaff(branchId, body as CreateStaffBody, role, m)
        : mode === 'roles'
          ? await changeStaffRoles(branchId, row!.staff_id, body as StaffRolesBody, role, m)
          : await deactivateStaff(branchId, row!.staff_id, body as DeactivateStaffBody, role, m);
    const code = !r.ok && 'problem' in r ? r.problem.code : null;
    if (code === 'PHONE_INVALID' || code === 'STAFF_PHONE_TAKEN' || code === 'PHONE_IS_CLIENT') {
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
      const badName = !names.ok;
      const badPhone = e164 === null;
      const badRoles = selected.length === 0;
      setNameShown(names);
      setPhoneError(badPhone);
      setRolesError(badRoles);
      if (badName || badPhone || badRoles) return;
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
  const confirm = async () => {
    if (dead || (mode !== 'add' && cur === null)) return;
    const body: Body =
      mode === 'add'
        ? { ...(names.name_he !== null ? { name_he: names.name_he } : {}), ...(names.name_en !== null ? { name_en: names.name_en } : {}), phone_e164: e164!, ...(form ? { form_of_address: form } : {}), roles: sortRoles(selected) as CreateStaffBody['roles'] }
        : mode === 'roles'
          ? { add: diff.add, remove: diff.remove, reason: trimmedReason, expected_version: cur!.version }
          : { reason: trimmedReason, expected_version: cur!.version };
    const r = await submit(body);
    if (r?.ok) onDone(t(mode === 'add' ? 'feedback.staffAdded' : mode === 'roles' ? 'feedback.staffRolesChanged' : 'feedback.staffRemoved'));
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
  const title = t(mode === 'add' ? 'staff.addTitle' : mode === 'roles' ? 'staff.changeRoles' : 'staff.removeTitle');
  const summary =
    mode === 'add'
      ? t('staff.confirmAdd', { name: shownName(names.name_he, names.name_en, lang), phone: e164 ? formatPhone(e164) : phone, roles: rolesText(selected) })
      : mode === 'remove'
        ? t('staff.confirmRemove', { name: person })
        : '';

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
              <p data-testid="staff-names">{t('names.confirm', { he: names.name_he ?? t('names.none'), en: names.name_en ?? t('names.none') })}</p>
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
                  he={nameHe}
                  en={nameEn}
                  onHe={(v) => (setNameHe(v), setNameShown(null))}
                  onEn={(v) => (setNameEn(v), setNameShown(null))}
                  shown={nameShown}
                />
                <TextField
                  label={t('staff.phone')}
                  type="tel"
                  dir="ltr"
                  autoComplete="off"
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setPhoneError(false);
                  }}
                  {...(phoneError ? { error: failureText(PHONE_BAD) } : {})}
                />
                <div className="st-choice" role="group" aria-label={t('account.form.label')}>
                  <p className="appt-lead">{t('account.form.label')}</p>
                  <div className="chip-row">
                    {FORMS.map(([value, key]) => (
                      <button key={value} type="button" className="chip" data-form={value} aria-pressed={form === value} onClick={() => setForm(form === value ? null : value)}>
                        {t(key)}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="st-person">{person}</p>
            )}
            {mode !== 'remove' ? (
              <>
                <RoleChips label={t('staff.roles')} shown={shown} selected={selected} locked={locked} onToggle={toggle} />
                {mode === 'add' && rolesError ? <p className="field-error">{t('staff.rolesRequired')}</p> : null}
              </>
            ) : null}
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
