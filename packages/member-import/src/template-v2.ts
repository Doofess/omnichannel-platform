import { MEMBER_COLUMNS, type Column } from './template-v1.js';

/**
 * Member import template, version 2 (L16, D444). The Members sheet has a Hebrew-name column and an English-name column
 * where version 1 had one `full_name`; at least one of the two is filled in each row. Every other column and the
 * Packages sheet are the same as version 1, so they are not repeated here. The reader refuses a version 2 file, which has no
 * gender column (`template_outdated`, `reader.ts`); these columns stay as the base of version 3 (`template-v3.ts`) and so
 * of version 4 (`template-v4.ts`), the only version the writer produces and the reader reads.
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
