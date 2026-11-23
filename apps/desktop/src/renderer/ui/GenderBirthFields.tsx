import { todayLocal } from '@omni/client-core';
import { GENDERS, type Gender } from '@omni/client-core/details';
import type { StringKey } from '@omni/strings';
import { useId } from 'react';
import { useLocale } from '../app/Providers';
import { RequiredMark } from './RequiredMark';
import { TextField } from './TextField';
import '../appointments/appointments.css';

export const GENDER_KEY: Record<Gender, StringKey> = {
  male: 'gender.male',
  female: 'gender.female',
  other: 'gender.other',
  prefer_not_to_say: 'gender.preferNotToSay',
};

/**
 * Gender chips and a birth date field, shared by the register dialog, the details dialog and the staff edit form (D464,
 * D465). Pressing the chosen chip clears it. Test ids are `<prefix>-gender-<value>` and `<prefix>-birth-date`. The
 * errors are checked by the caller with the shared rules (`isBirthDate`).
 */
export function GenderBirthFields({
  testIdPrefix,
  gender,
  birth,
  onGender,
  onBirth,
  birthError,
  disabled,
  required,
}: {
  testIdPrefix: string;
  gender: Gender | null;
  birth: string;
  onGender: (g: Gender | null) => void;
  /** `incomplete` is the browser's badInput: a half-typed date reads '' but is not an empty field. */
  onBirth: (v: string, incomplete: boolean) => void;
  birthError?: StringKey | null | undefined;
  disabled?: boolean | undefined;
  /** The red star on both labels (D503); a locked (disabled) pair gets none. */
  required?: boolean | undefined;
}) {
  const { t } = useLocale();
  const labelId = useId();
  return (
    <>
      <div className="st-choice" role="group" aria-labelledby={labelId}>
        <p id={labelId} className="appt-lead">
          {t('details.gender')}
          {required && !disabled ? <RequiredMark /> : null}
        </p>
        <div className="chip-row">
          {GENDERS.map((g) => (
            <button
              key={g}
              type="button"
              className="chip"
              data-testid={`${testIdPrefix}-gender-${g}`}
              aria-pressed={gender === g}
              disabled={disabled}
              onClick={() => onGender(gender === g ? null : g)}
            >
              {t(GENDER_KEY[g])}
            </button>
          ))}
        </div>
      </div>
      <TextField
        label={t('details.birthDate')}
        data-testid={`${testIdPrefix}-birth-date`}
        type="date"
        max={todayLocal().toString()}
        value={birth}
        disabled={disabled}
        {...(required ? { required: true } : {})}
        onChange={(e) => onBirth(e.target.value, e.target.validity.badInput)}
        onBlur={(e) => onBirth(e.target.value, e.target.validity.badInput)}
        {...(birthError ? { error: t(birthError) } : {})}
      />
    </>
  );
}
