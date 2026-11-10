import { useEffect, useRef, useState } from 'react';
import type { EditTourGuestBody, Tour } from '@omni/api-contract';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { normalizePhone } from '../auth/support';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { editTourGuest } from './api';
import { GuestFields } from './GuestFields';
import './tours.css';

/** Corrects the guest's name and phone (the giver and managers, any time until the erase). No notice goes out. */
export function GuestDialog({
  branchId,
  role,
  tour,
  onDone,
  onConflict,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  tour: Tour;
  onDone: (tour: Tour) => void;
  onConflict?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [name, setName] = useState(tour.guest?.name ?? '');
  const [phone, setPhone] = useState(tour.guest?.phone_e164 ?? '');
  const [phoneError, setPhoneError] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);

  const { submit, pending, failure } = useSubmit<EditTourGuestBody, Tour>(async (body, m) => {
    const r = await editTourGuest(branchId, tour.id, body, role, m);
    if (alive.current && !r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict?.();
    return r;
  });

  const save = async () => {
    if (pending || name.trim() === '') return;
    const e164 = normalizePhone(phone.trim());
    if (!e164) {
      setPhoneError(true);
      phoneRef.current?.focus();
      return;
    }
    const r = await submit({ guest_name: name.trim(), guest_phone_e164: e164, expected_version: tour.version });
    if (r?.ok && alive.current) onDone(r.data);
  };

  return (
    <Dialog
      open
      title={t('tours.correct')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <Button variant="primary" busy={pending} disabled={name.trim() === ''} onClick={() => void save()}>
          {t('tours.save')}
        </Button>
      }
    >
      <form
        className="book-form tour-form"
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          void save();
        }}
      >
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <GuestFields
          name={name}
          phone={phone}
          phoneError={phoneError}
          phoneRef={phoneRef}
          onName={setName}
          onPhone={(v) => {
            setPhone(v);
            setPhoneError(false);
          }}
        />
      </form>
    </Dialog>
  );
}
