import { useRef, useState } from 'react';
import { checkNames, type NameCheck } from '@omni/client-core';
import type { Member, StaffRow } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { NameFields } from '../ui/NameFields';
import { updateStaffNames } from '../staff/api';
import { updateMemberNames, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

/** Whose names the dialog edits: a member (member page) or a staff row (staff list). Always the copy the page last read. */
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

/**
 * Staff edit a person's Hebrew and English names (L16), gated by the caller (`members.edit_names` on the member page,
 * `staff.admin` within rank on a staff row). Both fields start from the stored names; an emptied one is sent as null and an
 * unchanged name is not checked again, so a legacy name stays. After a VERSION_CONFLICT the page reads the person again, the
 * input stays and the next press sends the new version under a new key.
 */
export function EditNamesDialog({ branchId, role, subject, onConflict, onDone, onClose }: EditNamesDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const person = personOf(subject);
  const [nameHe, setNameHe] = useState(person.name_he ?? '');
  const [nameEn, setNameEn] = useState(person.name_en ?? '');
  const [shown, setShown] = useState<NameCheck | null>(null);
  const finished = useRef(false);
  const { blocked, markConflict } = useConflictBlock(versionOf(subject));

  const { submit, pending, failure, reset } = useSubmit<{ name_he: string | null; name_en: string | null; version: number }, unknown>(async (body, m) => {
    const names = { name_he: body.name_he, name_en: body.name_en };
    const r =
      subject.kind === 'member'
        ? await updateMemberNames(branchId, idOf(subject), { ...names, expected_member_version: body.version }, role, m)
        : await updateStaffNames(branchId, idOf(subject), { ...names, expected_version: body.version }, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.version);
      onConflict();
    }
    return r;
  });

  const confirm = async () => {
    if (finished.current) return;
    // The read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    const check = checkNames({ he: nameHe, en: nameEn }, { he: person.name_he ?? null, en: person.name_en ?? null });
    setShown(check);
    if (!check.ok) return;
    const r = await submit({ name_he: check.name_he, name_en: check.name_en, version: versionOf(subject) });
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
      title={t('names.editTitle', { name: person.display_name })}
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
        />
      </div>
    </Dialog>
  );
}
