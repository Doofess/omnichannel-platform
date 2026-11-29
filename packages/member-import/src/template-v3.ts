import { type Column } from './template-v1.js';
import { MEMBER_COLUMNS_V2 } from './template-v2.js';

/**
 * Member import template, version 3 (L25, L27, D468). The Members sheet gains three columns straight after the English
 * name: `gender` (a dropdown of the four gender words), `birth_date` and `email`. Gender and birth date are required in
 * every row, email is optional. Everything else is the same as version 2, so it is not repeated here. The reader refuses
 * a version 3 file, whose names are not split into first and last (`template_outdated`, `reader.ts`); these columns stay
 * as the base of version 4 (`template-v4.ts`), the only version the writer produces and the reader reads.
 */
export const TEMPLATE_VERSION = 3;

/** The words a person writes in the gender column, in dropdown order; `normalise.ts` maps them to the wire values. */
export const GENDER_WORDS = ['זכר', 'נקבה', 'אחר', 'לא לציין'] as const;

export const MEMBER_COLUMNS_V3: readonly Column[] = MEMBER_COLUMNS_V2.flatMap((c): Column[] =>
  c.key === 'name_en'
    ? [
        c,
        { key: 'gender', label: 'מגדר', kind: 'list', list: GENDER_WORDS },
        { key: 'birth_date', label: 'תאריך לידה', kind: 'date' },
        { key: 'email', label: 'אימייל', kind: 'text' },
      ]
    : [c],
);
