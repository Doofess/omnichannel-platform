import { NAME_MAX } from '@omni/api-contract';
import type { NameCheck } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { TextField } from './TextField';

/**
 * The two name fields of a person form (L16): Hebrew first (right to left), English second (left to right), the hint under
 * them, and the "one is required" line when both were empty at Continue. `shown` is the last check, set by Continue and
 * cleared by typing; the letter errors are its field errors.
 */
export function NameFields({
  testIdPrefix,
  he,
  en,
  onHe,
  onEn,
  shown,
  hint = true,
  rule = 'none',
}: {
  testIdPrefix: string;
  he: string;
  en: string;
  onHe: (v: string) => void;
  onEn: (v: string) => void;
  shown: Pick<NameCheck, 'heError' | 'enError' | 'missing'> | null;
  /** The "fill in at least one" line; a form where names are optional hides it. */
  hint?: boolean;
  /** The red star (D503): 'oneOf' stars a field while the other is blank, 'both' stars both, 'none' neither. */
  rule?: 'none' | 'oneOf' | 'both';
}) {
  const { t } = useLocale();
  return (
    <>
      <TextField
        label={t('names.he')}
        data-testid={`${testIdPrefix}-he`}
        dir="rtl"
        autoComplete="off"
        maxLength={NAME_MAX}
        value={he}
        required={rule === 'both' || (rule === 'oneOf' && en.trim() === '')}
        onChange={(e) => onHe(e.target.value)}
        {...(shown?.heError ? { error: t(shown.heError) } : {})}
      />
      <TextField
        label={t('names.en')}
        data-testid={`${testIdPrefix}-en`}
        dir="ltr"
        autoComplete="off"
        maxLength={NAME_MAX}
        value={en}
        required={rule === 'both' || (rule === 'oneOf' && he.trim() === '')}
        onChange={(e) => onEn(e.target.value)}
        {...(shown?.enError ? { error: t(shown.enError) } : {})}
      />
      {shown?.missing ? (
        <p className="field-error" data-testid="names-missing" role="alert">
          {t('names.oneRequired')}
        </p>
      ) : null}
      {hint ? <p className="appt-note">{t('names.hint')}</p> : null}
    </>
  );
}
