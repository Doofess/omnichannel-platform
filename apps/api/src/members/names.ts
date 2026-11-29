import {
  checkPersonParts,
  isBirthDate,
  joinName,
  placeName,
  splitFullName,
  type Member,
  type NameLang,
  type NameParts,
  type NamesNeed,
  type UpdateMemberDetailsBody,
  type UpdateMemberNamesBody,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { loadMemberView } from './project.js';
import { audit, whoIs } from './status.js';

// A person's names (L16, D441-D443; Q1, D542-D543: a first and a last name in each language): the hand check shared by
// registration, add-staff, both names routes and the details form, and the member names write. Staff names are written in
// staff/admin.ts, and the details form in routes/me.ts, both with `checkedParts`.

/** The composed full names, `name_X` = "first last" (the first alone for a stored one-word name). */
export type NameFields = { name_he: string | null; name_en: string | null };
/** The four parts a write ends with; null is an empty part. */
export type PartFields = { first_name_he: string | null; last_name_he: string | null; first_name_en: string | null; last_name_en: string | null };
type PartKey = keyof PartFields;
/**
 * The name fields a request may carry. A create sends the optional parts, the legacy full names or the older single
 * `display_name`; an edit sends any of the six (a key left out keeps what is stored; null empties).
 */
export type NameBody = {
  display_name?: string | undefined;
  name_he?: string | null | undefined;
  name_en?: string | null | undefined;
} & Partial<Record<PartKey, string | null | undefined>>;
/**
 * `need`: how many languages must remain (`checkPersonParts`); it defaults to 'one'. `allowNone` is the older spelling of
 * `need: 'none'` on a create (a client or staff member registered with no name, D466); an edit ignores it.
 */
export type NameOptions = { allowNone?: boolean; need?: NamesNeed };

const PART_KEYS = ['first_name_he', 'last_name_he', 'first_name_en', 'last_name_en'] as const satisfies readonly PartKey[];
const LANGS = ['he', 'en'] as const satisfies readonly NameLang[];
const firstKey = (lang: NameLang): PartKey => (lang === 'he' ? 'first_name_he' : 'first_name_en');
const lastKey = (lang: NameLang): PartKey => (lang === 'he' ? 'last_name_he' : 'last_name_en');
const fullKey = (lang: NameLang): 'name_he' | 'name_en' => (lang === 'he' ? 'name_he' : 'name_en');

/** The name fields of a raw JSON body, for the checks that run before the body is parsed. A field that is not text is INVALID_REQUEST. */
export function nameInput(raw: Record<string, unknown>): NameBody {
  const out: NameBody = {};
  for (const key of ['display_name', 'name_he', 'name_en', ...PART_KEYS] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new DomainError('INVALID_REQUEST');
    if (key === 'display_name') {
      if (v === null) throw new DomainError('INVALID_REQUEST');
      out.display_name = v;
    } else out[key] = v;
  }
  return out;
}

/**
 * The route's check of a raw create body, before the body is parsed: NAME_INVALID for a half language, a part in the wrong
 * script or over NAME_PART_MAX, or no name where one is needed. A blank legacy `display_name` on its own stays a field error
 * of the body schema (INVALID_REQUEST), as it was before L16.
 */
export function checkRawNames(raw: Record<string, unknown>, opts: NameOptions = {}): void {
  const input = nameInput(raw);
  const onlyDisplayName = input.name_he === undefined && input.name_en === undefined && PART_KEYS.every((k) => input[k] === undefined);
  if (onlyDisplayName && input.display_name !== undefined && input.display_name.trim() === '') return;
  checkedParts(input, undefined, opts);
}

const text = (v: string | null | undefined): string => (v ?? '').trim();
const storedOf = (p: PartFields | undefined, lang: NameLang): NameParts | undefined =>
  p === undefined ? undefined : { first: p[firstKey(lang)], last: p[lastKey(lang)] };

/**
 * The parts a request ends with, or NAME_INVALID. For each language X:
 * 1. a `first_name_X` or `last_name_X` key is present (null included): those two (a missing one of them is empty);
 * 2. else a `name_X` key is present: on an edit, a full name equal to the stored one keeps the stored parts (so an
 *    installed app sending back "אנה מריה כהן" keeps אנה מריה / כהן); otherwise it is split at its first space;
 * 3. else, on a create that sends none of the six name keys, the legacy `display_name` placed by its letters and split
 *    (its letters are not checked again, as before Q1);
 * 4. else an edit keeps the stored parts, and a create has none.
 * Then `checkPersonParts` against `stored`: each part trimmed, 1 to NAME_PART_MAX characters, both parts of a started
 * language, the letter rule for each part that differs from its stored value, and a stored one-word name passes while
 * untouched. Any problem, or no language where one is needed, is NAME_INVALID.
 */
export function partsOrProblem(body: NameBody, stored?: PartFields, opts: NameOptions = {}): PartFields | 'NAME_INVALID' {
  const need: NamesNeed = opts.need ?? (opts.allowNone === true && stored === undefined ? 'none' : 'one');
  const { input, against } = resolveParts(body, stored);
  const check = checkPersonParts(input, against, need);
  if (!check.ok) return 'NAME_INVALID';
  return {
    first_name_he: check.he.first,
    last_name_he: check.he.last,
    first_name_en: check.en.first,
    last_name_en: check.en.last,
  };
}

/** Steps 1 to 4 of `partsOrProblem` alone, unchecked: the trimmed parts the request ends with (an empty part is null). */
export function sentParts(body: NameBody, stored?: PartFields): PartFields {
  const { input } = resolveParts(body, stored);
  const orNull = (v: string): string | null => (v === '' ? null : v);
  return {
    first_name_he: orNull(input.he.first),
    last_name_he: orNull(input.he.last),
    first_name_en: orNull(input.en.first),
    last_name_en: orNull(input.en.last),
  };
}

type Resolved = { input: Record<NameLang, { first: string; last: string }>; against: Record<NameLang, NameParts> | undefined };

function resolveParts(body: NameBody, stored: PartFields | undefined): Resolved {
  const noKeys = body.name_he === undefined && body.name_en === undefined && PART_KEYS.every((k) => body[k] === undefined);
  const placed = stored === undefined && noKeys && body.display_name !== undefined ? placeName(body.display_name) : null;
  const input = {} as Record<NameLang, { first: string; last: string }>;
  const against = {} as Record<NameLang, NameParts>;
  for (const lang of LANGS) {
    const kept = storedOf(stored, lang);
    const full = body[fullKey(lang)];
    let first: string;
    let last: string;
    let base: NameParts | undefined = kept;
    if (body[firstKey(lang)] !== undefined || body[lastKey(lang)] !== undefined) {
      first = text(body[firstKey(lang)]);
      last = text(body[lastKey(lang)]);
    } else if (full !== undefined) {
      const asStored = kept !== undefined && kept.first !== null && text(full) === joinName(kept.first, kept.last);
      const parts = asStored ? kept : splitFullName(full);
      first = text(parts.first);
      last = text(parts.last);
    } else if (placed !== null) {
      const parts = splitFullName(placed[fullKey(lang)]);
      first = text(parts.first);
      last = text(parts.last);
      // Placed by its letters already: compared with itself so the letters are not checked again, with the last name as
      // '' (not null) so that a one-word display_name still needs its last name.
      base = { first: parts.first, last: parts.last ?? '' };
    } else {
      first = text(kept?.first);
      last = text(kept?.last);
    }
    input[lang] = { first, last };
    against[lang] = base ?? { first: null, last: null };
  }
  return { input, against: stored === undefined && placed === null ? undefined : against };
}

/** The same check, thrown: the parts of a create or an edit, or NAME_INVALID. */
export function checkedParts(body: NameBody, stored?: PartFields, opts: NameOptions = {}): PartFields {
  const parts = partsOrProblem(body, stored, opts);
  if (parts === 'NAME_INVALID') throw new DomainError('NAME_INVALID');
  return parts;
}

/** The composed full names of four parts, as the database's `app.join_name` makes them. */
export function fullNamesOf(p: PartFields): NameFields {
  return { name_he: joinName(p.first_name_he, p.last_name_he), name_en: joinName(p.first_name_en, p.last_name_en) };
}

/** The four parts of a stored row or a Member body (a missing key is an empty part). */
export function partsOf(row: Partial<Record<PartKey, string | null | undefined>>): PartFields {
  return {
    first_name_he: row.first_name_he ?? null,
    last_name_he: row.last_name_he ?? null,
    first_name_en: row.first_name_en ?? null,
    last_name_en: row.last_name_en ?? null,
  };
}

const sameParts = (a: PartFields, b: PartFields): boolean => PART_KEYS.every((k) => a[k] === b[k]);

/**
 * Changes a member's names (D442, Q1): members.edit_names (a trainer only for their own trainee, which the database
 * function decides). The version is the member card's. Setting what is stored changes nothing and writes no audit row; a
 * change writes `member.names` with the four parts before and after, in this transaction. An unknown member, or one the
 * actor cannot read, is NOT_FOUND.
 */
export async function updateMemberNames(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: UpdateMemberNamesBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.edit_names');
  const current = await loadMemberView(tx, actor, memberId, today);
  // A staff viewer's body carries the stored parts (each left out when empty).
  const stored = partsOf(current);
  const parts = checkedParts(body, stored);

  // The function checks the version and the actor's reach, and moves the member's version when it changes something.
  await tx.execute(sql`
    select app.set_member_names(${memberId}::uuid, ${body.expected_member_version}::bigint, ${parts.first_name_he}::text,
                                ${parts.last_name_he}::text, ${parts.first_name_en}::text, ${parts.last_name_en}::text)`);
  if (!sameParts(parts, stored)) {
    await audit(tx, actor, who, { memberId, action: 'member.names', before: stored, after: parts, reason: null, operationId });
  }
  return loadMemberView(tx, actor, memberId, today);
}

/**
 * Changes a member's gender and birth date (D467): members.edit_names with the reach of the names (a trainer only for their
 * own trainee, which app.set_member_details decides). A birth date outside 1900-01-01 to today (Asia/Jerusalem) is
 * DETAILS_INVALID. The version is the member card's. Setting what is stored changes nothing and writes no audit row; a change
 * writes `member.details` with gender and birth date before and after, in this transaction. There is no email here: only
 * the client changes it (D467), and the strict body refuses the key. An unknown member, or one the actor cannot read, is NOT_FOUND.
 */
export async function updateMemberDetails(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: UpdateMemberDetailsBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.edit_names');
  const current = await loadMemberView(tx, actor, memberId, today);
  if (body.birth_date !== null && !isBirthDate(body.birth_date, today.toString())) throw new DomainError('DETAILS_INVALID');
  // A viewer who may write holds the reach that shows the birth date; the function refuses anyone else before the audit row.
  const before = { gender: current.gender ?? null, birth_date: current.birth_date ?? null };
  const after = { gender: body.gender, birth_date: body.birth_date };

  await tx.execute(sql`
    select app.set_member_details(${memberId}::uuid, ${body.expected_version}::bigint, ${after.gender}::text, ${after.birth_date}::date)`);
  if (before.gender !== after.gender || before.birth_date !== after.birth_date) {
    await audit(tx, actor, who, { memberId, action: 'member.details', before, after, reason: null, operationId });
  }
  return loadMemberView(tx, actor, memberId, today);
}
