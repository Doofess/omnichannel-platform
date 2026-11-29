import { todayLocal } from '@omni/client-core';
import { START_DATE_MIN, latestStartDate } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { DateField, GenderBirthFields } from '../ui/GenderBirthFields';
import { NameFields } from '../ui/NameFields';
import type { ActingRole } from './api';
import { usePersonForm, type NamesSubject } from './usePersonForm';
import '../appointments/appointments.css';

export type { NamesSubject };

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

/**
 * Staff edit a member's details (L16, D467): the first and last names in Hebrew and in English (Q1, D542), gender and birth date,
 * through `usePersonForm`, which
 * the staff card shares (S06: nothing opens this window for staff any more, but the staff subject still works). No email or home
 * address field: after the first sign-in only the person changes those. Gated by the caller (`members.edit_names` on the
 * member page, `staff.admin` within rank on a staff row). The four name fields start from the stored parts; an emptied one is
 * sent as null and an unchanged part is not checked again, so a stored one-word name stays while its language is untouched
 * and editing it asks for the last name. One confirm sends the names first, when
 * they changed, then the gender and birth date with the version the names call answered; a part that did not change is not
 * sent. The second call has its own key, derived from the first, so a lost answer retries both under the same keys. After a
 * VERSION_CONFLICT the page reads the person again, the input stays and the next press sends the new version.
 */
export function EditNamesDialog({ branchId, role, subject, onConflict, onDone, onClose }: EditNamesDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const person = subject.kind === 'member' ? subject.member : subject.row;
  const f = usePersonForm({ branchId, role, subject, onConflict, onDone, onNothing: onClose });
  const { pending, failure } = f;
  const close = () => {
    f.reset();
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
          <Button variant="primary" busy={pending} data-testid="edit-names-confirm" onClick={() => void f.confirm()}>
            {t('staff.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <NameFields
          testIdPrefix="edit-names"
          value={f.names}
          onChange={f.onName}
          shown={f.shown}
          rule="oneOf"
        />
        <GenderBirthFields
          testIdPrefix="edit-details"
          gender={f.gender}
          birth={f.birth}
          onGender={f.onGender}
          onBirth={f.onBirth}
          birthError={f.birthError}
        />
        {subject.kind === 'staff' ? (
          <DateField
            label={t('staff.startedOn')}
            testId="edit-details-started-on"
            min={START_DATE_MIN}
            max={latestStartDate(todayLocal().toString())}
            value={f.started}
            onChange={f.onStarted}
            error={f.startedError}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
