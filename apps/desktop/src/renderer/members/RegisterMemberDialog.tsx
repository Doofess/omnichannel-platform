import { useEffect, useRef, useState } from 'react';
import { checkNameParts, formatPhone, joinName, shownName, todayLocal, type NamePartsCheck, type NamePartsInput, type PartKey } from '@omni/client-core';
import { isBirthDate, isEmail, type Gender } from '@omni/client-core/details';
import type { ActivityBody, Member, RegisteredMember, RegisterMemberBody } from '@omni/api-contract';
import { normalizePhone } from '../auth/support';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { useFeedback } from '../ui/FeedbackDialog';
import { GenderBirthFields } from '../ui/GenderBirthFields';
import { NameFields } from '../ui/NameFields';
import { PhoneField } from '../ui/PhoneField';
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

const CLIENT = /^[0-9]{4,5}$/;
const code = (f: { kind: string; code?: string } | null) => (f && f.kind === 'problem' ? (f.code ?? null) : null);

/**
 * A receptionist or manager registers a member's phone with the client number (D094, D286, D466; names, gender, birth date and email are optional), in two steps (form, confirmation); a role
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
  const [nameParts, setNameParts] = useState<NamePartsInput>({ firstHe: '', lastHe: '', firstEn: '', lastEn: '' });
  const [phone, setPhone] = useState('');
  const [client, setClient] = useState('');
  const [gender, setGender] = useState<Gender | null>(null);
  const [birth, setBirth] = useState('');
  const [email, setEmail] = useState('');
  const [birthError, setBirthError] = useState(false);
  // A half-typed date reads '' but is not an empty field: Continue refuses it.
  const [birthPartial, setBirthPartial] = useState(false);
  const [emailError, setEmailError] = useState(false);
  // The "more details" group starts closed; a value or an error in it opens it, and only the person's own toggle closes it.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreFilled = gender !== null || birth !== '' || birthPartial || email !== '' || birthError || emailError;
  useEffect(() => {
    if (moreFilled) setMoreOpen(true);
  }, [moreFilled]);
  const [activateNow, setActivateNow] = useState(false);
  const [nameShown, setNameShown] = useState<NamePartsCheck | null>(null);
  const [phoneError, setPhoneError] = useState(false);
  const [clientError, setClientError] = useState(false);
  const [registered, setRegistered] = useState<Member | null>(null);
  // D500: the number's hidden client card came back instead of a new one; the finish says so.
  const restoredRef = useRef(false);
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
  // Names are optional (D466), but a language that has any part needs both (D542): need 'none'.
  const names = checkNameParts(nameParts, undefined, 'none');
  const fullHe = joinName(names.first_name_he, names.last_name_he);
  const fullEn = joinName(names.first_name_en, names.last_name_en);
  const willActivate = mayActivate && activateNow;

  const reg = useSubmit<RegisterMemberBody, RegisteredMember>(async (body, m) => {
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

  // #213: the window's body scrolls at the app's smallest size (640 high), so a press that finds an error brings the first
  // field in error into view. DOM order is the order on screen; focus scrolls the field in. Never on open, on typing or on Back.
  const body = useRef<HTMLDivElement>(null);
  const [focusTick, setFocusTick] = useState(0);
  const revealFirstError = () => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  useEffect(() => {
    if (focusTick > 0) revealFirstError();
  }, [focusTick]); // eslint-disable-line react-hooks/exhaustive-deps -- only a press that found an error reveals
  // A refused registration returns to the form (the step is set before the failure arrives): a field refusal focuses its field,
  // the "already registered" block at the bottom gets its Open existing button focused (which scrolls it into view, and keeps the
  // keyboard from being left with no control once Confirm is gone). A new answer is a new object, so each refusal reveals again.
  useEffect(() => {
    if (!regFailure) return;
    if (fieldFailure) revealFirstError();
    else if (existing) body.current?.querySelector<HTMLElement>('[data-testid="register-open-existing"]')?.focus();
  }, [regFailure]); // eslint-disable-line react-hooks/exhaustive-deps -- `fieldFailure` and `existing` are read from `regFailure`
  // A refused activation after the registration was saved (or a failed retry) swaps Confirm for the failed state, so the focus
  // would fall to the page body. Retry takes it, which scrolls the failed state into view. Each answer is a new object, and a
  // retry clears it first, so every failure reveals again; Retry mounts one render after the failure, hence `activationShown`.
  const activationFailure = act.failure;
  const activationShown = registered !== null && activationFailed;
  useEffect(() => {
    if (activationFailure && activationShown) body.current?.closest('dialog')?.querySelector<HTMLElement>('[data-testid="register-retry"]')?.focus();
  }, [activationFailure, activationShown]);

  const next = () => {
    // Names are optional (D466): a language that has any part needs both, each part in its own letters.
    const badName = !names.ok;
    const badPhone = e164 === null;
    const badClient = !CLIENT.test(client);
    const badBirth = birthPartial || (birth.trim() !== '' && !isBirthDate(birth.trim(), todayLocal().toString()));
    const badEmail = email.trim() !== '' && !isEmail(email.trim());
    setNameShown(names);
    setPhoneError(badPhone);
    setClientError(badClient);
    setBirthError(badBirth);
    setEmailError(badEmail);
    // An error that was already showing changes no state, so the refusal itself opens the group it is in.
    if (badBirth || badEmail) setMoreOpen(true);
    if (badName || badPhone || badClient || badBirth || badEmail) {
      setFocusTick((n) => n + 1);
      return;
    }
    reg.reset();
    setStep('confirm');
  };

  // The registration is done (and, if asked, activated): read the member for its page; a read that fails (a trainer) closes.
  const finish = async (m: Member) => {
    const r = await readMember(branchId, m.id, role);
    // A restored card stays inactive until a manager turns it on; once this dialog has turned it on, the activation line is true.
    const activated = willActivate && m.active;
    success(t(activated ? 'feedback.memberRegisteredActive' : restoredRef.current ? 'members.restored' : 'feedback.memberRegistered'));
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
        ...(names.first_name_he !== null ? { first_name_he: names.first_name_he } : {}),
        ...(names.last_name_he !== null ? { last_name_he: names.last_name_he } : {}),
        ...(names.first_name_en !== null ? { first_name_en: names.first_name_en } : {}),
        ...(names.last_name_en !== null ? { last_name_en: names.last_name_en } : {}),
        phone_e164: e164!,
        client_number: client,
        ...(gender ? { gender } : {}),
        ...(birth.trim() !== '' ? { birth_date: birth.trim() } : {}),
        ...(email.trim() !== '' ? { email: email.trim() } : {}),
      });
      if (!r?.ok) {
        end();
        return;
      }
      m = r.data;
      restoredRef.current = r.data.restored;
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
    name: shownName(fullHe, fullEn, lang) || t('person.noName'),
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
      <div className="book-form" data-testid="register-dialog" ref={body}>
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
              {t('names.confirm', { he: fullHe ?? t('names.none'), en: fullEn ?? t('names.none') })}
            </p>
          </div>
        ) : (
          <>
            <NameFields
              testIdPrefix="register-name"
              value={nameParts}
              onChange={(k: PartKey, v: string) => (setNameParts((cur) => ({ ...cur, [k]: v })), setNameShown(null))}
              shown={nameShown}
              hint={false}
            />
            <PhoneField
              label={t('staff.phone')}
              required
              data-testid="register-phone"
              autoComplete="off"
              inputMode="tel"
              value={phone}
              onValueChange={(held) => {
                setPhone(held);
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
              required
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
            <details className="reg-more" data-testid="register-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary>{t('register.moreDetails')}</summary>
              <div className="reg-more-body">
                <GenderBirthFields
                  testIdPrefix="register"
                  gender={gender}
                  birth={birth}
                  onGender={setGender}
                  onBirth={(v, incomplete) => (setBirth(v), setBirthPartial(incomplete), setBirthError(false))}
                  birthError={birthError || birthPartial ? 'details.birthDateInvalid' : null}
                />
                <TextField
                  label={t('details.email')}
                  data-testid="register-email"
                  type="email"
                  dir="ltr"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => (setEmail(e.target.value), setEmailError(false))}
                  {...(emailError ? { error: t('details.emailInvalid') } : {})}
                />
              </div>
            </details>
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
