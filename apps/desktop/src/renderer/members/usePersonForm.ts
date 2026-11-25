import { useRef, useState } from 'react';
import type { StringKey } from '@omni/strings';
import { checkNames, todayLocal, type NameCheck } from '@omni/client-core';
import { isBirthDate, isEmail, type Gender } from '@omni/client-core/details';
import { isStartDate, type Locality, type Member, type StaffRow } from '@omni/api-contract';
import { addressErrors, bodyOf, draftOf, sameAddress, withExactCity, type AddressDraft, type AddressErrors } from '../account/address';
import { useLocalities } from '../account/useLocalities';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { updateStaffDetails, updateStaffNames } from '../staff/api';
import { updateMemberDetails, updateMemberNames, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';

/** Whose details the form edits: a member (member page) or a staff row (staff card). Always the copy the page last read. */
export type NamesSubject = { kind: 'member'; member: Member } | { kind: 'staff'; row: StaffRow };

const idOf = (s: NamesSubject) => (s.kind === 'member' ? s.member.id : s.row.staff_id);
const versionOf = (s: NamesSubject | null) => (s === null ? -1 : s.kind === 'member' ? s.member.version : s.row.version);
const personOf = (s: NamesSubject | null): Partial<StaffRow & Member> => (s === null ? {} : s.kind === 'member' ? s.member : s.row) as Partial<StaffRow & Member>;
type Values = { nameHe: string; nameEn: string; gender: Gender | null; birth: string; started: string; email: string; address: AddressDraft };
const sameDraft = (a: AddressDraft, b: AddressDraft) => a.cityCode === b.cityCode && a.cityText === b.cityText && a.street === b.street && a.houseNumber === b.houseNumber;
const sameValues = (a: Values, b: Values) =>
  a.nameHe === b.nameHe && a.nameEn === b.nameEn && a.gender === b.gender && a.birth === b.birth && a.started === b.started && a.email === b.email && sameDraft(a.address, b.address);
const GENDER_VALUES: readonly string[] = ['male', 'female', 'other', 'prefer_not_to_say'];
const storedGender = (g: string | null | undefined): Gender | null => (g && GENDER_VALUES.includes(g) ? (g as Gender) : null);

type Body = {
  names: { name_he: string | null; name_en: string | null } | null;
  details: { gender: Gender | null; birth_date: string | null; started_on?: string; email?: string; home_address?: ReturnType<typeof bodyOf> } | null;
  version: number;
};

export type PersonFormOptions = {
  branchId: string;
  role: ActingRole;
  /** The person as the page last read them; null while no form is open (the staff card keeps the form at page level). */
  subject: NamesSubject | null;
  /** A staff person other than the viewer: the email and the home address are part of the form (D512d). */
  contact?: boolean;
  /** A VERSION_CONFLICT: read the person again so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** Any other refusal: the page reads the person again, so a step that was saved is not sent twice. */
  onRefused?: () => void;
  /** The write went through. */
  onDone: () => void;
  /** Nothing differs from the stored values. */
  onNothing?: () => void;
};

/**
 * The form of a person's details (L16, D467, S06): the Hebrew and English names, gender and birth date, for staff also the
 * start date and (for another person's card) the email and the home address. One validation and one save order for the
 * names window and the staff card. Both name fields start from the stored names; an emptied one is sent as null and an
 * unchanged name is not checked again, so a legacy name stays. One confirm sends the names first, when they changed, then
 * the details with the version the names call answered; a part that did not change is not sent. The second call has its own
 * key, derived from the first, so a lost answer retries both under the same keys. After a VERSION_CONFLICT the page reads
 * the person again, the input stays and the next press sends the new version. Whenever the person is read again, a field the
 * viewer did not touch (its draft still equals the value it opened with) takes the newly stored value, and a typed field keeps
 * its text, so Save never sends back an old value over someone else's change. `restart` starts a fresh draft.
 */
export function usePersonForm({ branchId, role, subject, contact = false, onConflict, onRefused, onDone, onNothing }: PersonFormOptions) {
  const { lang } = useLocale();
  const person = personOf(subject);
  const staff = subject?.kind === 'staff';
  const initial = (s: NamesSubject | null) => {
    const p = personOf(s);
    return {
      nameHe: p.name_he ?? '',
      nameEn: p.name_en ?? '',
      gender: storedGender(p.gender),
      birth: p.birth_date ?? '',
      started: s?.kind === 'staff' ? (s.row.started_on ?? '') : '',
      email: p.email ?? '',
      address: draftOf(p.home_address, lang),
    };
  };
  const [first] = useState(() => initial(subject));
  // The value each field opened with, or was last moved to (the stored values at that time). The draft is compared with it to
  // tell a field the viewer typed from one they did not touch; "changed" below is measured against the person as last read.
  const [opened, setOpened] = useState(first);
  const [nameHe, setNameHe] = useState(first.nameHe);
  const [nameEn, setNameEn] = useState(first.nameEn);
  const [gender, setGender] = useState<Gender | null>(first.gender);
  const [birth, setBirth] = useState(first.birth);
  // Staff only (D510). A row from an older server has no started_on: read as none.
  const [started, setStarted] = useState(first.started);
  const [startedPartial, setStartedPartial] = useState(false);
  const [startedError, setStartedError] = useState<StringKey | null>(null);
  const [shown, setShown] = useState<NameCheck | null>(null);
  const [birthBad, setBirthBad] = useState(false);
  // A half-typed date reads '' but is not a cleared field: it is refused, never sent as null.
  const [birthPartial, setBirthPartial] = useState(false);
  const [email, setEmailValue] = useState(first.email);
  const [emailError, setEmailError] = useState<StringKey | null>(null);
  const [address, setAddressValue] = useState<AddressDraft>(first.address);
  const [addressErrs, setAddressErrs] = useState<AddressErrors>({});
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
    if (nameHe === opened.nameHe) setNameHe(now.nameHe);
    if (nameEn === opened.nameEn) setNameEn(now.nameEn);
    if (gender === opened.gender) setGender(now.gender);
    if (birth === opened.birth && !birthPartial) setBirth(now.birth);
    if (started === opened.started && !startedPartial) setStarted(now.started);
    if (email === opened.email) setEmailValue(now.email);
    if (sameDraft(address, opened.address)) setAddressValue(now.address);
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
      if (!body.details) return r;
    }
    const details = body.details!;
    const key = { idempotencyKey: `${m.idempotencyKey}:details` };
    const r =
      subject!.kind === 'member'
        ? await updateMemberDetails(branchId, idOf(subject!), { ...details, expected_version: version } as never, role, key)
        : await updateStaffDetails(branchId, idOf(subject!), { ...details, expected_version: version } as never, role, key);
    if (!r.ok) refuse(r);
    return r;
  });

  const storedNames = { he: person.name_he ?? null, en: person.name_en ?? null };
  const namesChanged = nameHe.trim() !== (storedNames.he ?? '').trim() || nameEn.trim() !== (storedNames.en ?? '').trim();
  const birthValue = birth.trim() === '' ? null : birth.trim();
  const birthChanged = birthValue !== (person.birth_date ?? null);
  const startChanged = staff && started.trim() !== opened.started;
  const emailChanged = contact && email.trim() !== (person.email ?? '');
  const addressChanged = contact && !sameAddress(address, person.home_address);
  const genderChanged = gender !== storedGender(person.gender);
  /** Something typed differs from the stored values: the discard question, and Save's enabled state. */
  const dirty = namesChanged || genderChanged || birthChanged || birthPartial || startChanged || startedPartial || emailChanged || addressChanged;

  const confirm = async () => {
    if (subject === null || finished.current) return;
    // The read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    const check = checkNames({ he: nameHe, en: nameEn }, storedNames);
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
    if ((namesChanged && !check.ok) || bad || startErr || emailErr || Object.keys(addressFound).length > 0) return;
    const resolvedChanged = contact && !sameAddress(resolved, person.home_address);
    const detailsChanged = genderChanged || birthChanged || startedSend !== null || emailChanged || resolvedChanged;
    if (!namesChanged && !detailsChanged) {
      onNothing?.();
      return;
    }
    const r = await submit({
      names: namesChanged ? { name_he: check.name_he, name_en: check.name_en } : null,
      details: detailsChanged
        ? {
            gender,
            birth_date: birthValue,
            ...(startedSend !== null ? { started_on: startedSend } : {}),
            ...(emailChanged ? { email: email.trim() } : {}),
            ...(resolvedChanged ? { home_address: bodyOf(resolved) } : {}),
          }
        : null,
      version: versionOf(subject),
    });
    if (r?.ok) {
      finished.current = true;
      onDone();
    }
  };

  /** Starts the form again from `s` (the staff card's pencil): every field from the stored values, no error. */
  const restart = (s: NamesSubject) => {
    const v = initial(s);
    setNameHe(v.nameHe);
    setNameEn(v.nameEn);
    setGender(v.gender);
    setBirth(v.birth);
    setStarted(v.started);
    setOpened(v);
    setEmailValue(v.email);
    setAddressValue(v.address);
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
    nameHe,
    nameEn,
    onHe: (v: string) => (setNameHe(v), setShown(null)),
    onEn: (v: string) => (setNameEn(v), setShown(null)),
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
    localities: list.localities as Locality[] | null,
    dirty,
    confirm,
    restart,
    pending,
    failure,
    reset,
  };
}
