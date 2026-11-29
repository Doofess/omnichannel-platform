import {
  isBirthDate,
  isEmail,
  lockedDetails,
  missingDetails,
  MyContactBody,
  MyDetailsBody,
  PreferencesBody,
  SignoutBody,
  type Gender,
  type HomeAddress,
  type LockedField,
  type MyDetails,
  type MyDetailsResult,
} from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, localDateOf } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { jsonObject, optionalJsonObject, parseBody } from '../http/body.js';
import { VersionConflictError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { checkedParts, fullNamesOf, partsOf, sentParts, type PartFields } from '../members/names.js';
import { runIdempotent } from '../ops/idempotency.js';
import { addressFromBody, addressOfStored, assertAddressComplete, assertAddressValid } from '../staff/address.js';
import { nowOf } from './booking-read.js';

interface AccountRow extends Record<string, unknown> {
  id: string;
  version: number;
  language: string;
  form_of_address: string | null;
  verified_phone_e164: string | null;
  access_state: string;
}

interface PreferencesRow extends Record<string, unknown> {
  language: string;
  form_of_address: string | null;
  version: number;
  updated_at: string;
}

/**
 * Locks the caller's own account row and compares its version with the one the client saw. A stale version is
 * VERSION_CONFLICT with the current one, so the client can reload and retry.
 */
async function lockAccountVersion(tx: Tx, expected: number): Promise<void> {
  const rows = await tx.execute<{ v: number }>(
    sql`select version::int as v from app.app_accounts where id = app.ctx_account() for update`,
  );
  const current = rows[0]?.v;
  if (current === undefined) throw new DomainError('NOT_FOUND');
  if (current !== expected) throw new VersionConflictError(current);
}

/** What `app.me_details()` returns for the person behind the account (null: no live person). */
interface StoredDetails extends PartFields {
  kind: 'member' | 'staff';
  /** The composed full names of the parts (Q1). */
  name_he: string | null;
  name_en: string | null;
  gender: Gender | null;
  birth_date: string | null;
  email: string | null;
  home_address: HomeAddress | null;
  confirmed: boolean;
  /** Some active staff row of the account has a photo on a card, in any branch (false for a client). */
  staff_photo: boolean;
  /** The account can act as staff somewhere: a live grant at a branch with staff access on (false for a client). */
  staff_acts: boolean;
}

async function readDetails(tx: Tx): Promise<StoredDetails | null> {
  const rows = await tx.execute<{ d: StoredDetails | null }>(sql`select app.me_details() as d`);
  return rows[0]?.d ?? null;
}

/**
 * D505: a staff member who has not finished the first form, can act as staff somewhere and has no photo on any card
 * must save one first. Kept out of `missingDetails`, which stays about the person's own fields.
 */
function photoMissing(d: StoredDetails): boolean {
  return d.kind === 'staff' && !d.confirmed && d.staff_acts && !d.staff_photo;
}

/** The wire form of the stored details: the same fields and what the form still needs (`missing`). */
function myDetailsOf(d: StoredDetails): MyDetails {
  const missing: MyDetails['missing'] = missingDetails(d.kind, d);
  if (photoMissing(d)) missing.push('photo');
  return {
    kind: d.kind,
    name_he: d.name_he,
    name_en: d.name_en,
    gender: d.gender,
    birth_date: d.birth_date,
    email: d.email,
    home_address: d.kind === 'member' ? null : d.home_address,
    missing,
    locked: lockedDetails(d.confirmed, d),
    ...partsOf(d),
  };
}

const LANG_KEYS = {
  he: { first: 'first_name_he', last: 'last_name_he', full: 'name_he' },
  en: { first: 'first_name_en', last: 'last_name_en', full: 'name_en' },
} as const;

const trimmed = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

/**
 * Q1 (D543): whether the form sent a held (locked) language changed. Its parts, when either key is sent, are compared with
 * the stored parts; else its legacy full name with the stored full name; a language with no key at all is unchanged.
 */
function lockedNameChanged(body: MyDetailsBody, current: StoredDetails, lang: 'he' | 'en'): boolean {
  const k = LANG_KEYS[lang];
  if (body[k.first] !== undefined || body[k.last] !== undefined) {
    return trimmed(body[k.first]) !== current[k.first] || trimmed(body[k.last]) !== current[k.last];
  }
  return body[k.full] !== undefined && trimmed(body[k.full]) !== current[k.full];
}

/** Text the person left blank is no value. */
function blankToNull(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

async function detailsResult(tx: Tx, version: number): Promise<{ status: 200; data: MyDetailsResult }> {
  const stored = await readDetails(tx);
  if (stored === null) throw new DomainError('NOT_FOUND');
  return { status: 200, data: { account_version: version, details: myDetailsOf(stored) } };
}

function preferencesData(row: PreferencesRow): Record<string, unknown> {
  const data: Record<string, unknown> = { language: row.language, version: row.version, updated_at: row.updated_at };
  if (row.form_of_address !== null) data['form_of_address'] = row.form_of_address;
  return data;
}

/** The public sign-in configuration: no token, no account, nothing that depends on who asks. */
export function configurationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/auth/configuration', (c) => {
    return ok(c, { passkey_supported: false, phone_code_digits: 6 });
  });
  return routes;
}

/**
 * The signed-in account's own endpoints (section 5.2). Mounted at /api/v1 behind the auth and acting-role
 * middleware; every statement runs as app_api in the caller's own account context.
 */
export function accountRoutes(deps: Pick<AppDeps, 'db' | 'now'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/me', async (c) => {
    const actor = c.get('actor');
    const data = await withActor(deps.db, actor, async (tx) => {
      const rows = await tx.execute<AccountRow>(sql`
        select a.id, a.version::int as version, a.preferred_language as language, a.form_of_address,
               a.verified_phone_e164, a.access_state
        from app.app_accounts a
        where a.id = app.ctx_account()`);
      const account = rows[0];
      if (account === undefined) throw new DomainError('NOT_FOUND');
      const branches = await tx.execute<{ r: unknown[] }>(sql`select app.me_branches() as r`);
      const pin = await tx.execute<{ pin_set: boolean }>(sql`select app.desktop_pin_is_set() as pin_set`);
      const stored = await readDetails(tx);
      const details = stored === null ? null : myDetailsOf(stored);
      const out: Record<string, unknown> = {
        account_id: account.id,
        account_version: account.version,
        language: account.language,
        // The details form is needed by a person who lacks a required detail or has not confirmed the form yet (D464);
        // an account linked to no person is still waiting for admission and has no form.
        profile_completion_required: stored !== null && details !== null && (details.missing.length > 0 || !stored.confirmed),
        verified_phone_e164: account.verified_phone_e164,
        branches: branches[0]?.r ?? [],
        capabilities: [],
        passkey_enrollment_available: false,
        pin_set: pin[0]?.pin_set === true,
        details,
      };
      if (account.form_of_address !== null) out['form_of_address'] = account.form_of_address;
      return out;
    });
    return ok(c, data);
  });

  routes.put('/me/details', async (c) => {
    const body = parseBody(await jsonObject(c), MyDetailsBody);
    const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE).toString();
    return runIdempotent(c, 'me.details', body, async (tx) => {
      const current = await readDetails(tx);
      if (current === null) throw new DomainError('NOT_FOUND');
      const email = blankToNull(body.email);
      const address = addressFromBody(body.home_address);
      const storedAddress = addressOfStored(current.home_address);
      // D467: a reopened form (confirmed once) only fills what is empty. The names, gender and birth date a record holds
      // are locked: the form must send them back unchanged (a held name's keys may also be left out), they are not checked
      // again (a stored legacy name must not trap the person) and the record keeps them. A first form locks nothing.
      const locked = lockedDetails(current.confirmed, current);
      const isLocked = (f: LockedField): boolean => locked.includes(f);
      // Q1 (D543): a held language is locked as a whole and takes its stored parts. Every other language takes what the form
      // sent: its parts when either key is sent, else its legacy full name (kept as stored when equal, else split at the
      // first space); with neither it is empty, because the form is sent whole.
      const sent = sentParts(
        {
          name_he: body.name_he ?? null,
          name_en: body.name_en ?? null,
          ...(body.first_name_he === undefined ? {} : { first_name_he: body.first_name_he }),
          ...(body.last_name_he === undefined ? {} : { last_name_he: body.last_name_he }),
          ...(body.first_name_en === undefined ? {} : { first_name_en: body.first_name_en }),
          ...(body.last_name_en === undefined ? {} : { last_name_en: body.last_name_en }),
        },
        partsOf(current),
      );
      const he = isLocked('name_he');
      const en = isLocked('name_en');
      const parts: PartFields = {
        first_name_he: he ? current.first_name_he : sent.first_name_he,
        last_name_he: he ? current.last_name_he : sent.last_name_he,
        first_name_en: en ? current.first_name_en : sent.first_name_en,
        last_name_en: en ? current.last_name_en : sent.last_name_en,
      };
      const merged = {
        ...fullNamesOf(parts),
        gender: isLocked('gender') ? current.gender : body.gender,
        birth_date: isLocked('birth_date') ? current.birth_date : body.birth_date,
      };
      // In this order: what is missing (the staff photo included, D505), then the parts and letters of the names, then the
      // format of each value.
      if (missingDetails(current.kind, { ...merged, email }).length > 0 || photoMissing(current)) {
        throw new DomainError('DETAILS_INCOMPLETE');
      }
      // The tree (a street needs a city, a house number needs both) only for staff: a client never has an address, and a
      // non-empty one is refused below. It applies only when the address differs from the stored one (decision 1).
      if (current.kind === 'staff') assertAddressComplete(address, storedAddress);
      // A part equal to the stored one is not checked by its letters again, so a held name passes as it is, a held one-word
      // name included. A first form checks every part: a one-word name staff typed needs its last name (D464).
      const names = checkedParts(parts, current.confirmed ? partsOf(current) : undefined, { need: 'none' });
      if (!isLocked('birth_date') && !isBirthDate(body.birth_date, today)) throw new DomainError('DETAILS_INVALID');
      if (email !== null && !isEmail(email)) throw new DomainError('DETAILS_INVALID');
      if (address !== null && current.kind === 'member') throw new DomainError('DETAILS_INVALID');
      await assertAddressValid(tx, address);
      await lockAccountVersion(tx, body.expected_version);
      // Asked after the version lock, so a request that lost a race with another device's form gets VERSION_CONFLICT; one
      // that holds the current version read `current` with nothing committed in between (a commit would have moved the
      // version). Once the form is confirmed and nothing is missing, the person keeps PATCH /me/details for email and
      // home address and everything else is staff's (D467). A reopened form that sends a locked field changed is the same.
      if (current.confirmed && missingDetails(current.kind, current).length === 0) throw new DomainError('FORBIDDEN');
      if (he && lockedNameChanged(body, current, 'he')) throw new DomainError('FORBIDDEN');
      if (en && lockedNameChanged(body, current, 'en')) throw new DomainError('FORBIDDEN');
      if (isLocked('gender') && body.gender !== current.gender) throw new DomainError('FORBIDDEN');
      if (isLocked('birth_date') && body.birth_date !== current.birth_date) throw new DomainError('FORBIDDEN');
      const rows = await tx.execute<{ v: number }>(sql`
        select app.set_my_details(${names.first_name_he}::text, ${names.last_name_he}::text, ${names.first_name_en}::text,
                                  ${names.last_name_en}::text, ${merged.gender}::text, ${merged.birth_date}::date,
                                  ${email}::text, ${address?.city_code ?? null}::integer, ${address?.street ?? null}::text,
                                  ${address?.house_number ?? null}::text)::int as v`);
      const version = rows[0]?.v;
      if (version === undefined) throw new DomainError('NOT_FOUND');
      return detailsResult(tx, version);
    });
  });

  routes.patch('/me/details', async (c) => {
    const body = parseBody(await jsonObject(c), MyContactBody);
    return runIdempotent(c, 'me.contact', body, async (tx) => {
      const current = await readDetails(tx);
      if (current === null) throw new DomainError('NOT_FOUND');
      const setEmail = body.email !== undefined;
      const setAddress = body.home_address !== undefined;
      const email = blankToNull(body.email);
      // Key absent: the address is left alone. Present as null, {} or blank fields: cleared (D505). A client never has one.
      const address = addressFromBody(body.home_address);
      if (setAddress && current.kind === 'member') throw new DomainError('DETAILS_INVALID');
      // Staff need an email, so it cannot be cleared; the address can.
      if (setEmail && email === null && current.kind === 'staff') throw new DomainError('DETAILS_INCOMPLETE');
      if (email !== null && !isEmail(email)) throw new DomainError('DETAILS_INVALID');
      if (setAddress) {
        assertAddressComplete(address, addressOfStored(current.home_address));
        await assertAddressValid(tx, address);
      }
      await lockAccountVersion(tx, body.expected_version);
      const rows = await tx.execute<{ v: number }>(sql`
        select app.set_my_contact(${email}::text, ${address?.city_code ?? null}::integer, ${address?.street ?? null}::text,
                                  ${address?.house_number ?? null}::text, ${setEmail}::boolean, ${setAddress}::boolean)::int as v`);
      const version = rows[0]?.v;
      if (version === undefined) throw new DomainError('NOT_FOUND');
      return detailsResult(tx, version);
    });
  });

  routes.patch('/me/preferences', async (c) => {
    const body = parseBody(await jsonObject(c), PreferencesBody);
    return runIdempotent(c, 'me.preferences', body, async (tx) => {
      await lockAccountVersion(tx, body.expected_version);
      const rows = await tx.execute<PreferencesRow>(sql`
        update app.app_accounts
        set preferred_language = coalesce(${body.language ?? null}::text, preferred_language)
        where id = app.ctx_account()
        returning preferred_language as language, form_of_address, version::int as version, updated_at::text as updated_at`);
      const row = rows[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, data: preferencesData(row) };
    });
  });

  routes.post('/auth/signout', async (c) => {
    const body = parseBody(await optionalJsonObject(c), SignoutBody);
    const { sessionId } = c.get('actor');
    // The key is per session: one key used on another session of the account must not replay this sign-out.
    return runIdempotent(
      c,
      `auth.signout:${sessionId}`,
      body,
      async (tx) => {
        let revoked = false;
        if (body.installation_id !== undefined) {
          // Only the caller's own device rows. This runs first because the row policies need a live session.
          const rows = await tx.execute<{ id: string }>(sql`
            update app.device_push_tokens set state = 'revoked', revoked_at = now()
            where account_id = app.ctx_account() and installation_id = ${body.installation_id}::uuid
              and state = 'active'
            returning id`);
          revoked = rows.length > 0;
        }
        return { status: 200, data: { signed_out: true, device_binding_revoked: revoked } };
      },
      {
        // Last, in the same transaction: revokes session_access and deletes the auth.sessions row.
        afterRecord: async (tx) => {
          await tx.execute(sql`select app.sign_out_current_session()`);
        },
      },
    );
  });

  return routes;
}
