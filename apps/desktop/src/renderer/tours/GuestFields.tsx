import { useEffect, useRef, type Ref } from 'react';
import { useT } from '../app/Providers';
import { normalizePhone } from '../auth/support';
import { TextField } from '../ui/TextField';

/**
 * The guest's name and phone (D382: nothing else is recorded). The phone is a left-to-right tel field that becomes
 * E.164 when it leaves the field; what was typed stays beside the inline error when it is not a number.
 */
export function GuestFields({
  name,
  phone,
  phoneError,
  onName,
  onPhone,
  phoneRef,
}: {
  name: string;
  phone: string;
  phoneError: boolean;
  onName: (v: string) => void;
  onPhone: (v: string) => void;
  phoneRef?: Ref<HTMLInputElement>;
}) {
  const t = useT();
  // The cursor starts in the name. The dialog's own focusing (showModal) runs after this mounts and would pick the
  // Close button, so the name takes focus a moment later.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const id = setTimeout(() => nameRef.current?.focus(), 0);
    return () => clearTimeout(id);
  }, []);
  return (
    <>
      <TextField
        ref={nameRef}
        label={t('tours.guestName')}
        required
        value={name}
        maxLength={80}
        autoComplete="off"
        data-tour-name=""
        onChange={(e) => onName(e.target.value)}
      />
      <TextField
        ref={phoneRef}
        label={t('tours.guestPhone')}
        required
        type="tel"
        dir="ltr"
        inputMode="tel"
        autoComplete="off"
        value={phone}
        {...(phoneError ? { error: t('tours.phoneInvalid') } : {})}
        onChange={(e) => onPhone(e.target.value)}
        onBlur={() => {
          const e164 = normalizePhone(phone.trim());
          if (e164) onPhone(e164);
        }}
      />
    </>
  );
}
