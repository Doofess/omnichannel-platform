import { useRef, useState } from 'react';
import type { StringKey } from '@omni/strings';
import { checkNames, todayLocal, type NameCheck } from '@omni/client-core';
import { isBirthDate, type Gender } from '@omni/client-core/details';
import { START_DATE_MIN, isStartDate, latestStartDate, type Member, type StaffRow } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { DateField, GenderBirthFields } from '../ui/GenderBirthFields';
import { NameFields } from '../ui/NameFields';
import { updateStaffDetails, updateStaffNames } from '../staff/api';
import { updateMemberDetails, updateMemberNames, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

/** Whose details the dialog edits: a member (member page) or a staff row (staff list). Always the copy the page last read. */
export type NamesSubject = { kind: 'member'; member: Member } | { kind: 'staff'; row: StaffRow };

export type EditNamesDialogProps = {
  branchId: string;
  role: ActingRole;
  subject: NamesSubject;
  /** A VERSION_CONFLICT: read the person again so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** The write went through. */
  onDone: () => void;
  onClose: () => void;
};

const idOf = (s: NamesSubject) => (s.kind === 'member' ? s.member.id : s.row.staff_id);
const versionOf = (s: NamesSubject) => (s.kind === 'member' ? s.member.version : s.row.version);
const personOf = (s: NamesSubject) => (s.kind === 'member' ? s.member : s.row);
const GENDER_VALUES: readonly string[] = ['male', 'female', 'other', 'prefer_not_to_say'];
const storedGender = (g: string | null | undefined): Gender | null => (g && GENDER_VALUES.includes(g) ? (g as Gender) : null);

type Body = {
  names: { name_he: string | null; name_en: string | null } | null;
  details: { gender: Gender | null; birth_date: string | null; started_on?: string } | null;
  version: number;
};

/**
 * Staff edit a person's details (L16, D467): the Hebrew and English names, gender and birth date. There is no email or home
 * address field: after the first sign-in only the person changes those. Gated by the caller (`members.edit_names` on the
 * member page, `staff.admin` within rank on a staff row). Both name fields start from the stored names; an emptied one is
 * sent as null and an unchanged name is not checked again, so a legacy name stays. One confirm sends the names first, when
 * they changed, then the gender and birth date with the version the names call answered; a part that did not change is not
 * sent. The second call has its own key, derived from the first, so a lost answer retries both under the same keys. After a
 * VERSION_CONFLICT the page reads the person again, the input stays and the next press sends the new version.
 */
export function EditNamesDialog({ branchId, role, subject, onConflict, onDone, onClose }: EditNamesDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const person = personOf(subject);
  const [nameHe, setNameHe] = useState(person.name_he ?? '');
  const [nameEn, setNameEn] = useState(person.name_en ?? '');
  const [gender, setGender] = useState<Gender | null>(storedGender(person.gender));
  const [birth, setBirth] = useState(person.birth_date ?? '');
  // Staff only (D510). A row from an older server has no started_on: read as none.
  // "Changed" is measured against the value the window opened with, not the reloaded row: after a VERSION_CONFLICT the row
  // changes under the field, and an untouched field must still send nothing.
  const [openedStart] = useState(() => (subject.kind === 'staff' ? (subject.row.started_on ?? null) : null));
  const [started, setStarted] = useState(openedStart ?? '');
  const [startedPartial, setStartedPartial] = useState(false);
  const [startedError, setStartedError] = useState<StringKey | null>(null);
  const [shown, setShown] = useState<NameCheck | null>(null);
  const [birthBad, setBirthBad] = useState(false);
  // A half-typed date reads '' but is not a cleared field: it is refused, never sent as null.
  const [birthPartial, setBirthPartial] = useState(false);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(versionOf(subject));

  const { submit, pending, failure, reset } = useSubmit<Body, unknown>(async (body, m) => {
    const conflict = (v: number) => {
      markConflict(v);
      onConflict();
    };
    let version = body.version;
    if (body.names) {
      const r =
        subject.kind === 'member'
          ? await updateMemberNames(branchId, idOf(subject), { ...body.names, expected_member_version: version }, role, m)
          : await updateStaffNames(branchId, idOf(subject), { ...body.names, expected_version: version }, role, m);
      if (!r.ok) {
        if ('problem' in r && r.problem.code === 'VERSION_CONFLICT') conflict(body.version);
        return r;
      }
      version = (r.data as { version: number }).version ?? version;
      if (!body.details) return r;
    }
    const details = body.details!;
    const key = { idempotencyKey: `${m.idempotencyKey}:details` };
    const r =
      subject.kind === 'member'
        ? await updateMemberDetails(branchId, idOf(subject), { ...details, expected_version: version }, role, key)
        : await updateStaffDetails(branchId, idOf(subject), { ...details, expected_version: version }, role, key);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') conflict(body.version);
    return r;
  });

  const confirm = async () => {
    if (finished.current) return;
    // The read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    const stored = { he: person.name_he ?? null, en: person.name_en ?? null };
    const namesChanged = nameHe.trim() !== (stored.he ?? '').trim() || nameEn.trim() !== (stored.en ?? '').trim();
    const check = checkNames({ he: nameHe, en: nameEn }, stored);
    // Names are checked only when they changed, so a member registered without a name can still get a gender.
    setShown(namesChanged ? check : null);
    const birthValue = birth.trim() === '' ? null : birth.trim();
    const birthChanged = birthValue !== (person.birth_date ?? null);
    const bad = birthPartial || (birthChanged && birthValue !== null && !isBirthDate(birthValue, todayLocal().toString()));
    setBirthBad(bad);
    if ((namesChanged && !check.ok) || bad) return;
    // The start date: untouched sends no key; a changed one sends the new date; a date that was set cannot be emptied (the
    // apps never send null). A staff member with no date can keep saving other changes while it stays empty.
    let startedSend: string | null = null;
    if (subject.kind === 'staff') {
      const v = started.trim();
      const changed = v !== (openedStart ?? '');
      const err: StringKey | null = startedPartial ? 'staff.startedOnInvalid' : !changed ? null : v === '' ? 'staff.startedOnMissing' : isStartDate(v, todayLocal().toString()) ? null : 'staff.startedOnInvalid';
      setStartedError(err);
      if (err) return;
      if (changed) startedSend = v;
    }
    const detailsChanged = gender !== storedGender(person.gender) || birthChanged || startedSend !== null;
    if (!namesChanged && !detailsChanged) {
      onClose();
      return;
    }
    const r = await submit({
      names: namesChanged ? { name_he: check.name_he, name_en: check.name_en } : null,
      details: detailsChanged ? { gender, birth_date: birthValue, ...(startedSend !== null ? { started_on: startedSend } : {}) } : null,
      version: versionOf(subject),
    });
    if (r?.ok) {
      finished.current = true;
      onDone();
    }
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('details.editTitle', { name: person.display_name })}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} data-testid="edit-names-confirm" onClick={() => void confirm()}>
            {t('staff.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <NameFields
          testIdPrefix="edit-names"
          he={nameHe}
          en={nameEn}
          onHe={(v) => (setNameHe(v), setShown(null))}
          onEn={(v) => (setNameEn(v), setShown(null))}
          shown={shown}
          rule="oneOf"
        />
        <GenderBirthFields
          testIdPrefix="edit-details"
          gender={gender}
          birth={birth}
          onGender={setGender}
          onBirth={(v, incomplete) => (setBirth(v), setBirthPartial(incomplete), setBirthBad(false))}
          birthError={birthBad || birthPartial ? 'details.birthDateInvalid' : null}
        />
        {subject.kind === 'staff' ? (
          <DateField
            label={t('staff.startedOn')}
            testId="edit-details-started-on"
            min={START_DATE_MIN}
            max={latestStartDate(todayLocal().toString())}
            value={started}
            onChange={(v, incomplete) => (setStarted(v), setStartedPartial(incomplete), setStartedError(null))}
            error={startedError ?? (startedPartial ? 'staff.startedOnInvalid' : null)}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
