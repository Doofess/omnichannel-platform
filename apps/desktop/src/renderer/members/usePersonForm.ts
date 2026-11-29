import { useRef, useState } from 'react';
import type { StringKey } from '@omni/strings';
import { checkNameParts, inputOf, namePartsChanged, phoneForEditing, readPhoneField, todayLocal, type NamePartsCheck, type NamePartsInput, type PartKey } from '@omni/client-core';
import { isBirthDate, isEmail, type Gender } from '@omni/client-core/details';
import { isStartDate, type Locality, type Member, type StaffRow } from '@omni/api-contract';
import { addressErrors, bodyOf, draftOf, sameAddress, withExactCity, type AddressDraft, type AddressErrors } from '../account/address';
import { useLocalities } from '../account/useLocalities';
import { failureOf, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { recoverAccount, updateStaffDetails, updateStaffNames } from '../staff/api';
import type { BridgeResult } from '../../shared/bridge';
import { updateMemberDetails, updateMemberNames, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';

/** Whose details the form edits: a member (member page) or a staff row (staff card). Always the copy the page last read. */
export type NamesSubject = { kind: 'member'; member: Member } | { kind: 'staff'; row: StaffRow };

const idOf = (s: NamesSubject) => (s.kind === 'member' ? s.member.id : s.row.staff_id);
const versionOf = (s: NamesSubject | null) => (s === null ? -1 : s.kind === 'member' ? s.member.version : s.row.version);
const personOf = (s: NamesSubject | null): Partial<StaffRow & Member> => (s === null ? {} : s.kind === 'member' ? s.member : s.row) as Partial<StaffRow & Member>;
type Values = { names: NamePartsInput; gender: Gender | null; birth: string; started: string; email: string; address: AddressDraft; phone: string };
/** The phone as the field shows it: the stored number in local form; a member has none. */
const phoneText = (s: NamesSubject | null) => (s?.kind === 'staff' && s.row.phone_e164 ? phoneForEditing(s.row.phone_e164) : '');
const PHONE_BAD: Failure = { kind: 'problem', code: 'PHONE_INVALID', problem: { status: 400, code: 'PHONE_INVALID', fieldErrors: [] } };
const sameDraft = (a: AddressDraft, b: AddressDraft) => a.cityCode === b.cityCode && a.cityText === b.cityText && a.street === b.street && a.houseNumber === b.houseNumber;
const PART_KEYS: readonly PartKey[] = ['firstHe', 'lastHe', 'firstEn', 'lastEn'];
const sameNames = (a: NamePartsInput, b: NamePartsInput) => PART_KEYS.every((k) => a[k] === b[k]);
const sameValues = (a: Values, b: Values) =>
  sameNames(a.names, b.names) && a.gender === b.gender && a.birth === b.birth && a.started === b.started && a.email === b.email && a.phone === b.phone && sameDraft(a.address, b.address);
const GENDER_VALUES: readonly string[] = ['male', 'female', 'other', 'prefer_not_to_say'];
const storedGender = (g: string | null | undefined): Gender | null => (g && GENDER_VALUES.includes(g) ? (g as Gender) : null);

/** The four parts as the names call carries them (Q1, D542): always all four keys, an empty one as null. */
type PartFields = { first_name_he: string | null; last_name_he: string | null; first_name_en: string | null; last_name_en: string | null };
type Body = {
  names: PartFields | null;
  details: { gender: Gender | null; birth_date: string | null; started_on?: string; email?: string; home_address?: ReturnType<typeof bodyOf> } | null;
  /** The number change (S07, D513): sent last, through the recoveries route. `idChecked` is the answer to the question on Save. */
  phone: { e164: string; idChecked: boolean } | null;
  version: number;
};

export type PersonFormOptions = {
  branchId: string;
  role: ActingRole;
  /** The person as the page last read them; null while no form is open (the staff card keeps the form at page level). */
  subject: NamesSubject | null;
  /** A staff person other than the viewer: the email and the home address are part of the form (D512d). */
  contact?: boolean;
  /** A staff person other than the viewer, and the viewer may change numbers (accounts.recover): the phone is part of the form (S07, D513). */
  canPhone?: boolean;
  /** A VERSION_CONFLICT: read the person again so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** Any other refusal: the page reads the person again, so a step that was saved is not sent twice. */
  onRefused?: () => void;
  /** The write went through; `phone` says the number was changed too. */
  onDone: (done?: { phone: boolean }) => void;
  /** Nothing differs from the stored values. */
  onNothing?: () => void;
};

/**
 * The form of a person's details (L16, D467, S06): the names (a first and a last name in Hebrew and in English, Q1 D542), gender
 * and birth date, for staff also the start date and (for another person's card) the email and the home address. One validation
 * and one save order for the names window and the staff card. The four name fields start from the stored parts; an emptied one is
 * sent as null and an unchanged part is not checked again, so a stored one-word name stays while its language is untouched. One confirm sends the names first, when they changed, then
 * the details with the version the names call answered; a part that did not change is not sent. The second call has its own
 * key, derived from the first, so a lost answer retries both under the same keys. After a VERSION_CONFLICT the page reads
 * the person again, the input stays and the next press sends the new version. Whenever the person is read again, a field the
 * viewer did not touch (its draft still equals the value it opened with) takes the newly stored value, and a typed field keeps
 * its text, so Save never sends back an old value over someone else's change. `restart` starts a fresh draft.
 */
export function usePersonForm({ branchId, role, subject, contact = false, canPhone = false, onConflict, onRefused, onDone, onNothing }: PersonFormOptions) {
  const { lang } = useLocale();
  const person = personOf(subject);
  const staff = subject?.kind === 'staff';
  const initial = (s: NamesSubject | null) => {
    const p = personOf(s);
    return {
      names: inputOf(p),
      gender: storedGender(p.gender),
      birth: p.birth_date ?? '',
      started: s?.kind === 'staff' ? (s.row.started_on ?? '') : '',
      email: p.email ?? '',
      address: draftOf(p.home_address, lang),
      phone: phoneText(s),
    };
  };
  const [first] = useState(() => initial(subject));
  // The value each field opened with, or was last moved to (the stored values at that time). The draft is compared with it to
  // tell a field the viewer typed from one they did not touch; "changed" below is measured against the person as last read.
  const [opened, setOpened] = useState(first);
  const [names, setNames] = useState(first.names);
  const [gender, setGender] = useState<Gender | null>(first.gender);
  const [birth, setBirth] = useState(first.birth);
  // Staff only (D510). A row from an older server has no started_on: read as none.
  const [started, setStarted] = useState(first.started);
  const [startedPartial, setStartedPartial] = useState(false);
  const [startedError, setStartedError] = useState<StringKey | null>(null);
  const [shown, setShown] = useState<NamePartsCheck | null>(null);
  const [birthBad, setBirthBad] = useState(false);
  // A half-typed date reads '' but is not a cleared field: it is refused, never sent as null.
  const [birthPartial, setBirthPartial] = useState(false);
  const [email, setEmailValue] = useState(first.email);
  const [emailError, setEmailError] = useState<StringKey | null>(null);
  const [address, setAddressValue] = useState<AddressDraft>(first.address);
  const [addressErrs, setAddressErrs] = useState<AddressErrors>({});
  // The phone (S07): typed text, the error of a number that is not one, the refusal of the number call, and the question on Save.
  const phoneOn = canPhone && subject?.kind === 'staff';
  const [phone, setPhoneValue] = useState(first.phone);
  const [phoneBad, setPhoneBad] = useState(false);
  const [phoneFailure, setPhoneFailure] = useState<Failure | null>(null);
  const [ask, setAsk] = useState<{ phoneOnly: boolean } | null>(null);
  const list = useLocalities(contact && subject !== null);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(versionOf(subject));

  // The person was read again (a VERSION_CONFLICT, an expired photo, a confirmed window, a window focus): every field whose draft
  // still equals the value it opened with moves to the newly stored value, so the input shows it and an untouched field never
  // sends the old one back over someone else's change; a field the viewer typed keeps the typed text. The newly stored values
  // become the opened values, and the comparisons below against the current person are then right. The start date follows the
  // same rule. A half-typed date counts as typed. Adjusting state while rendering is React's way to derive state from a prop.
  const now = subject === null ? null : initial(subject);
  if (now !== null && !sameValues(opened, now)) {
    // Each part on its own: one the viewer did not touch takes the stored value, one that was typed keeps its text.
    if (PART_KEYS.some((k) => names[k] === opened.names[k] && names[k] !== now.names[k])) {
      setNames((cur) => Object.fromEntries(PART_KEYS.map((k) => [k, cur[k] === opened.names[k] ? now.names[k] : cur[k]])) as NamePartsInput);
    }
    if (gender === opened.gender) setGender(now.gender);
    if (birth === opened.birth && !birthPartial) setBirth(now.birth);
    if (started === opened.started && !startedPartial) setStarted(now.started);
    if (email === opened.email) setEmailValue(now.email);
    if (sameDraft(address, opened.address)) setAddressValue(now.address);
    if (phone === opened.phone) setPhoneValue(now.phone);
    setOpened(now);
  }

  const { submit, pending, failure, reset } = useSubmit<Body, unknown>(async (body, m) => {
    // The page reads the person again and the version moves on; a refusal that is not a conflict reads again too.
    const refuse = (r: { ok: boolean }) => {
      if ('problem' in r && (r as { problem: { code: string } }).problem.code === 'VERSION_CONFLICT') {
        markConflict(body.version);
        onConflict();
      } else {
        onRefused?.();
      }
    };
    let version = body.version;
    let last: BridgeResult<unknown> | null = null;
    if (body.names) {
      const r =
        subject!.kind === 'member'
          ? await updateMemberNames(branchId, idOf(subject!), { ...body.names, expected_member_version: version }, role, m)
          : await updateStaffNames(branchId, idOf(subject!), { ...body.names, expected_version: version }, role, m);
      if (!r.ok) {
        refuse(r);
        return r;
      }
      version = (r.data as { version: number }).version ?? version;
      last = r;
    }
    if (body.details) {
      const key = { idempotencyKey: `${m.idempotencyKey}:details` };
      const r =
        subject!.kind === 'member'
          ? await updateMemberDetails(branchId, idOf(subject!), { ...body.details, expected_version: version } as never, role, key)
          : await updateStaffDetails(branchId, idOf(subject!), { ...body.details, expected_version: version } as never, role, key);
      if (!r.ok) {
        refuse(r);
        return r;
      }
      last = r;
    }
    if (body.phone) {
      // Last: it signs the person out, and it is the call most likely to be refused. Names and details already sent stay saved.
      const r = await recoverAccount(
        branchId,
        { member_id: null, staff_id: idOf(subject!), new_phone_e164: body.phone.e164, id_checked: body.phone.idChecked, reason: 'staff_card' },
        role,
        { idempotencyKey: `${m.idempotencyKey}:phone` },
      );
      if (!r.ok) {
        if ('problem' in r && r.problem.code === 'ID_CHECK_REQUIRED' && !body.phone.idChecked) setAsk({ phoneOnly: true });
        else setPhoneFailure(failureOf(r));
        onRefused?.();
      }
      return r;
    }
    return last!;
  });

  const namesChanged = namePartsChanged(names, person);
  const birthValue = birth.trim() === '' ? null : birth.trim();
  const birthChanged = birthValue !== (person.birth_date ?? null);
  const startChanged = staff && started.trim() !== opened.started;
  const emailChanged = contact && email.trim() !== (person.email ?? '');
  const addressChanged = contact && !sameAddress(address, person.home_address);
  const genderChanged = gender !== storedGender(person.gender);
  // The same number typed with spaces, dashes or as 05X is not a change; the shown text of a saved number the reader refuses is that number, unchanged; other text that is not a number differs.
  const phoneNumber = readPhoneField(phone.trim(), person.phone_e164 ?? null);
  const phoneChanged = phoneOn && (phoneNumber === null ? phone.trim() !== phoneText(subject) : phoneNumber !== (person.phone_e164 ?? null));
  /** Something typed differs from the stored values: the discard question, and Save's enabled state. */
  const dirty = namesChanged || genderChanged || birthChanged || birthPartial || startChanged || startedPartial || emailChanged || addressChanged || phoneChanged;

  /**
   * Save. `answered` is the tick of the question window; `phoneOnly` sends only the number again (names and details were sent by
   * the press that the server's ID_CHECK_REQUIRED answered), so they are neither checked nor sent twice.
   */
  const confirm = async ({ answered = false, phoneOnly = false }: { answered?: boolean; phoneOnly?: boolean } = {}) => {
    if (subject === null || finished.current) return;
    // The read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    setPhoneFailure(null);
    if (phoneOnly) {
      if (phoneNumber === null) return;
      const r = await submit({ names: null, details: null, phone: { e164: phoneNumber, idChecked: true }, version: versionOf(subject) });
      if (r !== undefined) setAsk(null);
      if (r?.ok) {
        finished.current = true;
        onDone({ phone: true });
      }
      return;
    }
    const check = checkNameParts(names, person, 'one');
    // Names are checked only when they changed, so a member registered without a name can still get a gender.
    setShown(namesChanged ? check : null);
    const bad = birthPartial || (birthChanged && birthValue !== null && !isBirthDate(birthValue, todayLocal().toString()));
    setBirthBad(bad);
    // The start date: untouched sends no key; a changed one sends the new date; a date that was set cannot be emptied (the
    // apps never send null). A staff member with no date can keep saving other changes while it stays empty.
    let startedSend: string | null = null;
    let startErr: StringKey | null = null;
    if (staff) {
      const v = started.trim();
      startErr = startedPartial ? 'staff.startedOnInvalid' : !startChanged ? null : v === '' ? 'staff.startedOnMissing' : isStartDate(v, todayLocal().toString()) ? null : 'staff.startedOnInvalid';
      setStartedError(startErr);
      if (startChanged && !startErr) startedSend = v;
    }
    // The email and the home address (a manager changes another person's, D512d). Text typed in the city field and not picked
    // is resolved when it names one city exactly, as in Settings.
    let emailErr: StringKey | null = null;
    let resolved = address;
    let addressFound: AddressErrors = {};
    if (contact) {
      if (emailChanged) emailErr = email.trim() === '' ? 'details.required' : !isEmail(email) ? 'details.emailInvalid' : null;
      resolved = withExactCity(address, list.localities);
      addressFound = addressErrors(resolved, person.home_address);
      setEmailError(emailErr);
      setAddressErrs(addressFound);
      setAddressValue(resolved);
    }
    // A number that is not one is refused like the Add staff window refuses it; nothing is sent.
    const phoneErr = phoneChanged && phoneNumber === null;
    setPhoneBad(phoneErr);
    if ((namesChanged && !check.ok) || bad || startErr || emailErr || phoneErr || Object.keys(addressFound).length > 0) return;
    const phoneSend = phoneChanged ? phoneNumber : null;
    const resolvedChanged = contact && !sameAddress(resolved, person.home_address);
    const detailsChanged = genderChanged || birthChanged || startedSend !== null || emailChanged || resolvedChanged;
    if (!namesChanged && !detailsChanged && phoneSend === null) {
      onNothing?.();
      return;
    }
    // A number of a person who signed in is changed only after the question (the tick); the server decides who has an account, and
    // a row that says it never signed in goes without one (an ID_CHECK_REQUIRED answer then opens the question too).
    if (phoneSend !== null && !answered && subject.kind === 'staff' && subject.row.state !== 'invited') {
      setAsk({ phoneOnly: false });
      return;
    }
    const r = await submit({
      names: namesChanged
        ? { first_name_he: check.first_name_he, last_name_he: check.last_name_he, first_name_en: check.first_name_en, last_name_en: check.last_name_en }
        : null,
      details: detailsChanged
        ? {
            gender,
            birth_date: birthValue,
            ...(startedSend !== null ? { started_on: startedSend } : {}),
            ...(emailChanged ? { email: email.trim() } : {}),
            ...(resolvedChanged ? { home_address: bodyOf(resolved) } : {}),
          }
        : null,
      phone: phoneSend !== null ? { e164: phoneSend, idChecked: answered } : null,
      version: versionOf(subject),
    });
    if (answered && r !== undefined) setAsk(null);
    if (r?.ok) {
      finished.current = true;
      onDone({ phone: phoneSend !== null });
    }
  };

  /** Starts the form again from `s` (the staff card's pencil): every field from the stored values, no error. */
  const restart = (s: NamesSubject) => {
    const v = initial(s);
    setNames(v.names);
    setGender(v.gender);
    setBirth(v.birth);
    setStarted(v.started);
    setOpened(v);
    setEmailValue(v.email);
    setAddressValue(v.address);
    setPhoneValue(v.phone);
    setPhoneBad(false);
    setPhoneFailure(null);
    setAsk(null);
    setStartedPartial(false);
    setStartedError(null);
    setShown(null);
    setBirthBad(false);
    setBirthPartial(false);
    setEmailError(null);
    setAddressErrs({});
    finished.current = false;
    reset();
  };

  return {
    names,
    onName: (k: PartKey, v: string) => (setNames((cur) => ({ ...cur, [k]: v })), setShown(null)),
    shown,
    gender,
    onGender: setGender,
    birth,
    onBirth: (v: string, incomplete: boolean) => (setBirth(v), setBirthPartial(incomplete), setBirthBad(false)),
    birthError: (birthBad || birthPartial ? 'details.birthDateInvalid' : null) as StringKey | null,
    started,
    onStarted: (v: string, incomplete: boolean) => (setStarted(v), setStartedPartial(incomplete), setStartedError(null)),
    startedError: startedError ?? (startedPartial ? ('staff.startedOnInvalid' as StringKey) : null),
    email,
    onEmail: (v: string) => (setEmailValue(v), setEmailError(null)),
    emailError,
    address,
    onAddress: (a: AddressDraft) => (setAddressValue(a), setAddressErrs({})),
    addressErrs,
    phone,
    onPhone: (v: string) => (setPhoneValue(v), setPhoneBad(false), setPhoneFailure(null)),
    /** The phone's own error: a number that is not one, or the refusal of the number call (shown by the field, not in the card's banner). */
    phoneError: (phoneBad ? PHONE_BAD : phoneFailure) as Failure | null,
    /** The question on Save is open; the tick answers it, Cancel drops it. */
    question: ask !== null && subject !== null,
    answerQuestion: () => confirm({ answered: true, phoneOnly: ask?.phoneOnly === true }),
    cancelQuestion: () => (setAsk(null), reset()),
    localities: list.localities as Locality[] | null,
    dirty,
    confirm,
    restart,
    pending,
    failure: ask !== null || phoneBad || phoneFailure !== null ? null : failure,
    reset,
  };
}
