import { todayLocal } from '@omni/client-core';
import { GENDERS, type Gender } from '@omni/client-core/details';
import type { StringKey } from '@omni/strings';
import { useId } from 'react';
import { useLocale } from '../app/Providers';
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
}: {
  testIdPrefix: string;
  gender: Gender | null;
  birth: string;
  onGender: (g: Gender | null) => void;
  /** `incomplete` is the browser's badInput: a half-typed date reads '' but is not an empty field. */
  onBirth: (v: string, incomplete: boolean) => void;
  birthError?: StringKey | null | undefined;
  disabled?: boolean | undefined;
}) {
  const { t } = useLocale();
  return (
    <>
      <GenderChips testIdPrefix={testIdPrefix} gender={gender} onGender={onGender} disabled={disabled} />
      <DateField
        label={t('details.birthDate')}
        testId={`${testIdPrefix}-birth-date`}
        max={todayLocal().toString()}
        value={birth}
        disabled={disabled}
        onChange={onBirth}
        error={birthError}
      />
    </>
  );
}

/** The gender chips (D464): pressing the chosen chip clears it. Test ids are `<prefix>-gender-<value>`. */
export function GenderChips({
  testIdPrefix,
  gender,
  onGender,
  disabled,
}: {
  testIdPrefix: string;
  gender: Gender | null;
  onGender: (g: Gender | null) => void;
  disabled?: boolean | undefined;
}) {
  const { t } = useLocale();
  const labelId = useId();
  return (
    <div className="st-choice" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="appt-lead">
        {t('details.gender')}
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
  );
}

/**
 * The date input of the birth date, with its own label, range and error text, so the staff start date uses the same field
 * (D510). `incomplete` is the browser's badInput: a half-typed date reads '' but is not an empty field.
 */
export function DateField({
  label,
  testId,
  min,
  max,
  value,
  onChange,
  error,
  required,
  disabled,
}: {
  label: string;
  testId: string;
  min?: string | undefined;
  max: string;
  value: string;
  onChange: (v: string, incomplete: boolean) => void;
  error?: StringKey | null | undefined;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
}) {
  const { t } = useLocale();
  return (
    <TextField
      label={label}
      data-testid={testId}
      type="date"
      {...(min ? { min } : {})}
      max={max}
      value={value}
      {...(required ? { required } : {})}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value, e.target.validity.badInput)}
      onBlur={(e) => onChange(e.target.value, e.target.validity.badInput)}
      {...(error ? { error: t(error) } : {})}
    />
  );
}
