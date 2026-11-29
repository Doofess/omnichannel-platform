import { NAME_PART_MAX, partRequired, type NamePartsCheck, type NamePartsInput, type PartKey } from '@omni/client-core';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';
import { TextField } from './TextField';

/** Which row each part sits in, and the label and text direction of its input. */
const ROWS: { lang: 'he' | 'en'; dir: 'rtl' | 'ltr'; parts: { key: PartKey; part: 'first' | 'last'; label: StringKey }[] }[] = [
  {
    lang: 'he',
    dir: 'rtl',
    parts: [
      { key: 'firstHe', part: 'first', label: 'names.firstHe' },
      { key: 'lastHe', part: 'last', label: 'names.lastHe' },
    ],
  },
  {
    lang: 'en',
    dir: 'ltr',
    parts: [
      { key: 'firstEn', part: 'first', label: 'names.firstEn' },
      { key: 'lastEn', part: 'last', label: 'names.lastEn' },
    ],
  },
];

/**
 * The four name fields of a person form (Q1, D542): one row per language, Hebrew first (right to left), English second (left
 * to right). In each row the first name sits at the row's start and the last name beside it, two equal columns. `shown` is the
 * last check, set by Continue or Save and cleared by typing: each part carries its own error, and `missing` (neither language
 * has a name) adds the "one is required" line under the rows. The test ids are `<prefix>-first-he`, `-last-he`, `-first-en`
 * and `-last-en`. `only` draws one language's row alone, for the staff card where each language is its own slot. A `locked`
 * language is shown whole and read-only (D467, D543).
 */
export function NameFields({
  testIdPrefix,
  value,
  onChange,
  shown,
  hint = true,
  rule = 'none',
  locked,
  only,
}: {
  testIdPrefix: string;
  value: NamePartsInput;
  onChange: (key: PartKey, v: string) => void;
  shown: Pick<NamePartsCheck, 'errors' | 'missing'> | null;
  /** The "first and last name in at least one language" line; a form where names are optional hides it. */
  hint?: boolean;
  /** The red star (D503, D542): 'oneOf' stars the language that has text, or all four while both are empty; 'both' stars all four; 'none' stars a language only once it has text. */
  rule?: 'none' | 'oneOf' | 'both';
  /** A language held whole (D467): both its parts are read-only and unstarred. */
  locked?: { he?: boolean; en?: boolean };
  only?: 'he' | 'en';
}) {
  const { t } = useLocale();
  const last = only === undefined || only === 'en';
  return (
    <>
      {ROWS.filter((r) => only === undefined || only === r.lang).map((r) => (
        <div key={r.lang} className="name-row" data-lang={r.lang}>
          {r.parts.map(({ key, part, label }) => {
            const error = shown?.errors[key];
            return (
              <TextField
                key={key}
                label={t(label)}
                data-testid={`${testIdPrefix}-${part}-${r.lang}`}
                dir={r.dir}
                autoComplete="off"
                maxLength={NAME_PART_MAX}
                value={value[key]}
                disabled={locked?.[r.lang] === true}
                required={partRequired(rule, value, key)}
                onChange={(e) => onChange(key, e.target.value)}
                {...(error ? { error: t(error) } : {})}
              />
            );
          })}
        </div>
      ))}
      {last && shown?.missing ? (
        <p className="field-error" data-testid="names-missing" role="alert">
          {t('names.oneRequired')}
        </p>
      ) : null}
      {last && hint ? <p className="appt-note">{t('names.partsHint')}</p> : null}
    </>
  );
}
