import {
  NAME_MAX,
  isBirthDate,
  isEnglishName,
  isHebrewName,
  placeName,
  type Member,
  type UpdateMemberDetailsBody,
  type UpdateMemberNamesBody,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { loadMemberView } from './project.js';
import { audit, whoIs } from './status.js';

// A person's two names (L16, D441-D443): the hand check shared by registration, add-staff and both names routes, and the
// member names write. Staff names are written in staff/admin.ts, which uses `namesOrProblem` too.

export type NameFields = { name_he: string | null; name_en: string | null };
/** The name fields a request may carry: a create sends the optional three, an edit sends both new names (null clears). */
export type NameBody = { display_name?: string | undefined; name_he?: string | null | undefined; name_en?: string | null | undefined };

/** The name fields of a raw JSON body, for the checks that run before the body is parsed. A field that is not text is INVALID_REQUEST. */
export function nameInput(raw: Record<string, unknown>): NameBody {
  const out: NameBody = {};
  for (const key of ['display_name', 'name_he', 'name_en'] as const) {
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
 * The route's check of a raw create body, before the body is parsed: NAME_INVALID for no name or a name in the wrong script.
 * A blank legacy `display_name` on its own stays a field error of the body schema (INVALID_REQUEST), as it was before L16.
 */
export function checkRawNames(raw: Record<string, unknown>, opts: NameOptions = {}): void {
  const input = nameInput(raw);
  if (input.name_he === undefined && input.name_en === undefined && input.display_name !== undefined && input.display_name.trim() === '') return;
  checkedNames(input, undefined, opts);
}

/** `allowNone`: a create may carry no name at all (a client registered by reception, D466). Staff and edits still need one. */
export type NameOptions = { allowNone?: boolean };

/**
 * The names a request ends with, or NAME_INVALID. Each name is trimmed and an empty one is null; at least one must remain;
 * none is longer than NAME_MAX. A Hebrew name needs Hebrew letters and no Latin letter, an English name the other way round.
 *
 * Without `stored` (a create), `name_he` and `name_en` win when either is sent; otherwise the legacy `display_name` is placed
 * by its letters, as the database does for an insert that gives only it. With `stored` (an edit), a field that equals its
 * stored value is not checked by its letters again, so a moved legacy name such as `Moshe כהן` never blocks the other field,
 * and a field left out (undefined) keeps its stored value.
 */
export function namesOrProblem(
  body: NameBody,
  stored?: { name_he: string | null; name_en: string | null },
  opts: NameOptions = {},
): NameFields | 'NAME_INVALID' {
  const clean = (v: string | null | undefined): string | null => {
    const t = (v ?? '').trim();
    return t === '' ? null : t;
  };
  // D466: only a create (no stored names) with `allowNone` may end with no name; an edit that would leave none stays
  // NAME_INVALID (the database's NAME_REQUIRED is the backstop).
  const noneOk = opts.allowNone === true && stored === undefined;
  let he: string | null;
  let en: string | null;
  if (stored === undefined && body.name_he === undefined && body.name_en === undefined) {
    if (body.display_name === undefined) return noneOk ? { name_he: null, name_en: null } : 'NAME_INVALID';
    ({ name_he: he, name_en: en } = placeName(body.display_name));
  } else {
    he = body.name_he === undefined && stored !== undefined ? clean(stored.name_he) : clean(body.name_he);
    en = body.name_en === undefined && stored !== undefined ? clean(stored.name_en) : clean(body.name_en);
  }
  if (he === null && en === null) return noneOk ? { name_he: null, name_en: null } : 'NAME_INVALID';
  if ((he ?? '').length > NAME_MAX || (en ?? '').length > NAME_MAX) return 'NAME_INVALID';
  // The letter rule applies to the fields the request gave; a legacy display_name was placed by its letters already.
  const given = stored !== undefined || body.name_he !== undefined || body.name_en !== undefined;
  if (given) {
    if (he !== null && he !== clean(stored?.name_he) && !isHebrewName(he)) return 'NAME_INVALID';
    if (en !== null && en !== clean(stored?.name_en) && !isEnglishName(en)) return 'NAME_INVALID';
  }
  return { name_he: he, name_en: en };
}

/** The same check, thrown: the names of a create or an edit, or NAME_INVALID. */
export function checkedNames(
  body: NameBody,
  stored?: { name_he: string | null; name_en: string | null },
  opts: NameOptions = {},
): NameFields {
  const names = namesOrProblem(body, stored, opts);
  if (names === 'NAME_INVALID') throw new DomainError('NAME_INVALID');
  return names;
}

/**
 * Changes a member's two names (D442): members.edit_names (a trainer only for their own trainee, which the database
 * function decides). The version is the member card's. Setting what is stored changes nothing and writes no audit row; a
 * change writes `member.names` with the names before and after, in this transaction. An unknown member, or one the actor
 * cannot read, is NOT_FOUND.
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
  const stored: NameFields = { name_he: current.name_he ?? null, name_en: current.name_en ?? null };
  const names = checkedNames(body, stored);

  // The function checks the version and the actor's reach, and moves the member's version when it changes something.
  await tx.execute(sql`
    select app.set_member_names(${memberId}::uuid, ${body.expected_member_version}::bigint, ${names.name_he}::text, ${names.name_en}::text)`);
  const unchanged = names.name_he === stored.name_he && names.name_en === stored.name_en;
  if (!unchanged) {
    await audit(tx, actor, who, { memberId, action: 'member.names', before: stored, after: names, reason: null, operationId });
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
