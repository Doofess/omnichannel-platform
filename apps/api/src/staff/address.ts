import {
  isHouseNumber,
  isStreet,
  missingAddressFields,
  type AddressValues,
  type HomeAddress,
  type HomeAddressInput,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';

/**
 * The staff home address in the API (D507, D505): four columns in the database, an object on the wire. The tree is the
 * city, then the street, then the house number: a street needs a city and a house number needs both. The whole address
 * may be empty. The database functions and the contact guard trigger check the same rules; these run first so the caller
 * gets a problem code and not a database error.
 */

const trimmed = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

/**
 * What a person sent as their address: the text trimmed, blank text and a missing key empty, and an address with nothing
 * in it (null, `{}`, all blank) `null`. The caller decides what null means (no change or clear) from the key itself.
 */
export function addressFromBody(raw: HomeAddressInput | null | undefined): AddressValues | null {
  if (raw === null || raw === undefined) return null;
  const a: AddressValues = {
    city_code: raw.city_code ?? null,
    street: trimmed(raw.street),
    house_number: trimmed(raw.house_number),
  };
  return a.city_code === null && a.street === null && a.house_number === null ? null : a;
}

/** The stored address as the three values the form sends back (null: none stored). */
export function addressOfStored(h: HomeAddress | null): AddressValues | null {
  if (h === null) return null;
  return { city_code: h.city_code, street: trimmed(h.street), house_number: trimmed(h.house_number) };
}

const NONE: AddressValues = { city_code: null, street: null, house_number: null };

/**
 * A broken tree is DETAILS_INCOMPLETE, but only when the address differs from the stored one: a row saved before the
 * city existed holds a street alone, and sending it back unchanged must save (decision 1). `a` null is no address.
 */
export function assertAddressComplete(a: AddressValues | null, stored: AddressValues | null): void {
  if (missingAddressFields(a ?? NONE, stored ?? NONE).length > 0) throw new DomainError('DETAILS_INCOMPLETE');
}

/** The values are well formed and the city exists: DETAILS_INVALID otherwise (never the foreign key's 500). */
export async function assertAddressValid(tx: Tx, a: AddressValues | null): Promise<void> {
  if (a === null) return;
  if (a.street !== null && !isStreet(a.street)) throw new DomainError('DETAILS_INVALID');
  if (a.house_number !== null && !isHouseNumber(a.house_number)) throw new DomainError('DETAILS_INVALID');
  if (a.city_code !== null) {
    // Outside the column's range the cast below would fail in the database, so it is refused here.
    if (a.city_code < 1 || a.city_code > 2147483647) throw new DomainError('DETAILS_INVALID');
    const rows = await tx.execute<{ found: boolean }>(
      sql`select exists(select 1 from app.localities where code = ${a.city_code}::integer) as found`,
    );
    if (rows[0]?.found !== true) throw new DomainError('DETAILS_INVALID');
  }
}
