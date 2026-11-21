import { MEMBER_COLUMNS, type Column } from './template-v1.js';

/**
 * Member import template, version 2 (L16, D444). The Members sheet has a Hebrew-name column and an English-name column
 * where version 1 had one `full_name`; at least one of the two is filled in each row. Every other column and the
 * Packages sheet are the same as version 1, so they are not repeated here. The reader still reads this
 * version and version 1 (`reader.ts`); the writer produces version 3 (`template-v3.ts`).
 */
export const TEMPLATE_VERSION = 2;

export const MEMBER_COLUMNS_V2: readonly Column[] = MEMBER_COLUMNS.flatMap((c): Column[] =>
  c.key === 'full_name'
    ? [
        { key: 'name_he', label: 'שם מלא בעברית', kind: 'text' },
        { key: 'name_en', label: 'שם מלא באנגלית', kind: 'text' },
      ]
    : [c],
);
