import { type Column } from './template-v1.js';
import { MEMBER_COLUMNS_V3 } from './template-v3.js';

/**
 * Member import template, version 4 (Q1, D544). The two full-name columns of version 3 become four: the first and the
 * last name in Hebrew in place of `name_he`, and the first and the last name in English in place of `name_en`. In every
 * language a row has a name in, both parts are required (D542). Everything else is the same as version 3, so it is not
 * repeated here. The writer produces this version and it is the only one the reader reads: a version 1, 2 or 3 file is
 * refused as a whole (`template_outdated`, `reader.ts`).
 */
export const TEMPLATE_VERSION = 4;

export const MEMBER_COLUMNS_V4: readonly Column[] = MEMBER_COLUMNS_V3.flatMap((c): Column[] =>
  c.key === 'name_he'
    ? [
        { key: 'first_name_he', label: 'שם פרטי בעברית', kind: 'text' },
        { key: 'last_name_he', label: 'שם משפחה בעברית', kind: 'text' },
      ]
    : c.key === 'name_en'
      ? [
          { key: 'first_name_en', label: 'שם פרטי באנגלית', kind: 'text' },
          { key: 'last_name_en', label: 'שם משפחה באנגלית', kind: 'text' },
        ]
      : [c],
);
