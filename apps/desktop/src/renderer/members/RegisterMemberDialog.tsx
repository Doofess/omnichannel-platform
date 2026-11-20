import { useEffect, useRef, useState } from 'react';
import { checkNames, formatPhone, shownName, type NameCheck } from '@omni/client-core';
import type { ActivityBody, Member, RegisterMemberBody } from '@omni/api-contract';
import { normalizePhone } from '../auth/support';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { useFeedback } from '../ui/FeedbackDialog';
import { NameFields } from '../ui/NameFields';
import { TextField } from '../ui/TextField';
import { fetchMembers } from '../appointments/api';
import { readMember, registerMember, setMemberActivity, type ActingRole } from './api';
import '../appointments/appointments.css';
import '../staff/staff.css';
import './members.css';

export type RegisterMemberDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  /** The acting role holds `members.activity` (D335): the form offers "activate now". */
  mayActivate: boolean;
  /** The member whose page should open (just registered, or the one already registered under that phone). */
  onRegistered: (member: Member) => void;
  onClose: () => void;
};

const FORMS = [
  ['masculine', 'account.form.masculine'],
  ['feminine', 'account.form.feminine'],
  ['prefer_not_to_say', 'account.form.preferNotToSay'],
] as const;
type Form = (typeof FORMS)[number][0];

const CLIENT = /^[0-9]{4,5}$/;
const code = (f: { kind: string; code?: string } | null) => (f && f.kind === 'problem' ? (f.code ?? null) : null);

/**
 * A staff member registers a member's phone with the client number (D094, D286), in two steps (form, confirmation); a role
 * with `members.activity` can activate the membership at once (D345). Register and activate are two writes with their own
 * keys: once register has answered, this dialog keeps the answered member and never sends register again. A lost activation
 * answer retries under the same key, a conflict re-reads the member and the retry sends its new version.
 */
export function RegisterMemberDialog({ open, ...rest }: RegisterMemberDialogProps) {
  return open ? <RegisterForm {...rest} /> : null;
}

function RegisterForm({ branchId, role, mayActivate, onRegistered, onClose }: Omit<RegisterMemberDialogProps, 'open'>) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const { success } = useFeedback();
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [nameHe, setNameHe] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [phone, setPhone] = useState('');
  const [client, setClient] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [activateNow, setActivateNow] = useState(false);
  const [nameShown, setNameShown] = useState<NameCheck | null>(null);
  const [phoneError, setPhoneError] = useState(false);
  const [clientError, setClientError] = useState(false);
  const [registered, setRegistered] = useState<Member | null>(null);
  const [activationFailed, setActivationFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [looking, setLooking] = useState(false);
  const regRef = useRef(registered);
  regRef.current = registered;
  // The version a refused activation sent. While the registered member still has it, the re-read after the conflict has
  // not supplied a newer one (it is out, or it failed), so Retry reads again instead of sending.
  const conflictRef = useRef<number | null>(null);
  /** Reads the registered member again; a read that succeeds replaces the version the activation sends. */
  const rereadRegistered = async (memberId: string) => {
    const again = await readMember(branchId, memberId, role);
    if (again.ok) {
      setRegistered(again.data);
      regRef.current = again.data;
    }
  };
  const waitingForRead = () => regRef.current !== null && conflictRef.current === regRef.current.version;
  // One confirm (register, activation, the follow-up read) runs at a time; Back, Confirm and Retry wait for it to end.
  const [working, setWorking] = useState(false);
  const workingRef = useRef(false);
  const begin = () => {
    if (workingRef.current) return false;
    workingRef.current = true;
    setWorking(true);
    return true;
  };
  const end = () => {
    workingRef.current = false;
    setWorking(false);
  };

  const e164 = normalizePhone(phone.trim());
  const names = checkNames({ he: nameHe, en: nameEn });
  const willActivate = mayActivate && activateNow;

  const reg = useSubmit<RegisterMemberBody, Member>(async (body, m) => {
    const r = await registerMember(branchId, body, role, m);
    const c = !r.ok && 'problem' in r ? r.problem.code : null;
    if (c === 'PHONE_INVALID' || c === 'CLIENT_NUMBER_INVALID' || c === 'CLIENT_NUMBER_TAKEN' || c === 'PHONE_ALREADY_REGISTERED' || c === 'PHONE_IS_STAFF') setStep('form');
    return r;
  });
  const act = useSubmit<ActivityBody & { member_id: string }, Member>(async ({ member_id, ...body }, m) => {
    const r = await setMemberActivity(branchId, member_id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      conflictRef.current = body.expected_version;
      await rereadRegistered(member_id);
    }
    return r;
  });

  const regFailure = reg.failure;
  const regCode = code(regFailure);
  const phoneBad = phoneError || regCode === 'PHONE_INVALID' || regCode === 'PHONE_IS_STAFF';
  const clientBad = clientError || regCode === 'CLIENT_NUMBER_INVALID' || regCode === 'CLIENT_NUMBER_TAKEN';
  const existing = regCode === 'PHONE_ALREADY_REGISTERED';
  const fieldFailure = regCode === 'PHONE_INVALID' || regCode === 'CLIENT_NUMBER_INVALID' || regCode === 'CLIENT_NUMBER_TAKEN' || regCode === 'PHONE_IS_STAFF';

  // Each edit makes an "open existing" lookup that is still out stale: its answer opens nothing.
  const lookupGen = useRef(0);
  // A lookup still out when the dialog closes opens nothing either (the page could be showing a new Register by then).
  useEffect(
    () => () => {
      lookupGen.current += 1;
    },
    [],
  );
  const edited = () => {
    lookupGen.current += 1;
    reg.reset();
    setNotFound(false);
  };

  const next = () => {
    const badName = !names.ok;
    const badPhone = e164 === null;
    const badClient = !CLIENT.test(client);
    setNameShown(names);
    setPhoneError(badPhone);
    setClientError(badClient);
    if (badName || badPhone || badClient) return;
    reg.reset();
    setStep('confirm');
  };

  // The registration is done (and, if asked, activated): read the member for its page; a read that fails (a trainer) closes.
  const finish = async (m: Member) => {
    const r = await readMember(branchId, m.id, role);
    success(t(willActivate && m.active ? 'feedback.memberRegisteredActive' : 'feedback.memberRegistered'));
    if (r.ok) onRegistered(r.data);
    else onClose();
  };

  /** True when the membership is active and the dialog is finishing; false leaves the failed state for a retry. */
  const activate = async (m: Member) => {
    const r = await act.submit({ member_id: m.id, active: true, expected_version: m.version, reason: t('memberAdmin.activatedOnRegister') });
    if (r?.ok) {
      setActivationFailed(false);
      await finish(r.data);
      return true;
    }
    if (r) setActivationFailed(true);
    return false;
  };

  const confirm = async () => {
    if (!begin()) return;
    let m = regRef.current;
    if (!m) {
      const r = await reg.submit({
        ...(names.name_he !== null ? { name_he: names.name_he } : {}),
        ...(names.name_en !== null ? { name_en: names.name_en } : {}),
        phone_e164: e164!,
        client_number: client,
        ...(form ? { form_of_address: form } : {}),
      });
      if (!r?.ok) {
        end();
        return;
      }
      m = r.data;
      setRegistered(m);
      regRef.current = m;
    }
    if (!willActivate) await finish(m);
    else if (!(await activate(m))) end();
  };

  const retry = async () => {
    const m = regRef.current;
    if (!m || !begin()) return;
    // The read the conflict started has not supplied a newer version: read again instead of sending the old one.
    if (waitingForRead()) {
      await rereadRegistered(m.id);
      end();
      return;
    }
    if (!(await activate(m))) end();
  };

  const openExisting = async () => {
    if (looking || e164 === null) return;
    setLooking(true);
    setNotFound(false);
    const gen = lookupGen.current;
    const r = await fetchMembers(branchId, role, { phone_e164: e164 });
    setLooking(false);
    if (gen !== lookupGen.current) return;
    const hit = r.ok ? r.data.data[0] : undefined;
    if (hit) onRegistered(hit);
    else setNotFound(true);
  };

  const pending = reg.pending || act.pending || working;
  const summary = t(willActivate ? 'memberAdmin.confirmRegisterActive' : 'memberAdmin.confirmRegister', {
    name: shownName(names.name_he, names.name_en, lang),
    phone: e164 ? formatPhone(e164) : phone,
    number: client,
  });
  const failed = registered !== null && activationFailed;
  const banner = act.failure ?? (fieldFailure || existing ? null : regFailure);

  return (
    <Dialog
      open
      title={t('memberAdmin.registerTitle')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        failed ? (
          <>
            <Button variant="quiet" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="secondary" data-testid="register-open-member" disabled={pending} onClick={() => onRegistered(registered)}>
              {t('memberAdmin.openMember')}
            </Button>
            <Button variant="primary" data-testid="register-retry" busy={pending} onClick={() => void retry()}>
              {t('memberAdmin.activateRetry')}
            </Button>
          </>
        ) : step === 'form' ? (
          <>
            <Button variant="quiet" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" data-testid="register-continue" onClick={next}>
              {t('common.continue')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={() => (reg.reset(), setStep('form'))} disabled={pending}>
              {t('common.back')}
            </Button>
            <Button variant="primary" data-testid="register-confirm" busy={pending} onClick={() => void confirm()}>
              {t('staff.confirm')}
            </Button>
          </>
        )
      }
    >
      <div className="book-form" data-testid="register-dialog">
        {failed ? (
          <div data-testid="register-activation-failed">
            <Banner tone="danger">{t('memberAdmin.activationFailed')}</Banner>
          </div>
        ) : null}
        {banner ? <Banner tone="danger">{failureText(banner)}</Banner> : null}
        {failed ? null : step === 'confirm' ? (
          <div className="st-summary" data-step="confirm">
            <p>{summary}</p>
            <p data-testid="register-names">
              {t('names.confirm', { he: names.name_he ?? t('names.none'), en: names.name_en ?? t('names.none') })}
            </p>
          </div>
        ) : (
          <>
            <NameFields
              testIdPrefix="register-name"
              he={nameHe}
              en={nameEn}
              onHe={(v) => (setNameHe(v), setNameShown(null))}
              onEn={(v) => (setNameEn(v), setNameShown(null))}
              shown={nameShown}
            />
            <TextField
              label={t('staff.phone')}
              data-testid="register-phone"
              type="tel"
              dir="ltr"
              autoComplete="off"
              inputMode="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setPhoneError(false);
                edited();
              }}
              {...(phoneBad
                ? {
                    error:
                      regCode === 'PHONE_IS_STAFF' && regFailure
                        ? failureText(regFailure)
                        : failureText({ kind: 'problem', code: 'PHONE_INVALID', problem: { status: 400, code: 'PHONE_INVALID', fieldErrors: [] } }),
                  }
                : {})}
            />
            <TextField
              label={t('memberAdmin.clientNumber')}
              data-testid="register-client"
              dir="ltr"
              autoComplete="off"
              inputMode="numeric"
              placeholder={t('memberAdmin.clientNumberHint')}
              value={client}
              onChange={(e) => {
                setClient(e.target.value.replace(/\D/g, '').slice(0, 5));
                setClientError(false);
                edited();
              }}
              {...(clientBad ? { error: regFailure && regCode !== 'PHONE_INVALID' && fieldFailure ? failureText(regFailure) : t('memberAdmin.clientNumberHint') } : {})}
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
            {mayActivate ? (
              <label className="ml-all">
                <input type="checkbox" data-testid="register-activate" checked={activateNow} onChange={(e) => setActivateNow(e.target.checked)} />
                <span>{t('memberAdmin.activateNow')}</span>
              </label>
            ) : (
              <p className="appt-note" data-testid="register-starts-inactive">
                {t('memberAdmin.startsInactive')}
              </p>
            )}
            {existing ? (
              <div className="reg-existing">
                <Banner tone="danger">{failureText(regFailure!)}</Banner>
                <Button variant="secondary" data-testid="register-open-existing" busy={looking} onClick={() => void openExisting()}>
                  {t('memberAdmin.openExisting')}
                </Button>
                {notFound ? <p className="field-error">{t('memberAdmin.existingNotFound')}</p> : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
