import {
  isHouseNumber,
  isStreet,
  missingAddressFields,
  type AddressField,
  type AddressValues,
  type HomeAddress,
  type HomeAddressInput,
  type Locality,
} from '@omni/api-contract';
import { exactLocality } from '@omni/client-core/localities';
import type { Lang, StringKey } from '@omni/strings';

/**
 * What the address fields hold while a staff member edits them (D507): the picked city's code, the text in the city field
 * (a picked city's name, or text typed and not picked yet), the street and the house number. The country is always Israel
 * and is not held. The phone app's `AddressDraft` is the same shape.
 */
export type AddressDraft = { cityCode: number | null; cityText: string; street: string; houseNumber: string };

export const EMPTY_ADDRESS: AddressDraft = { cityCode: null, cityText: '', street: '', houseNumber: '' };

/** The field errors by wire name; each is `details.required`. */
export type AddressErrors = Partial<Record<AddressField, StringKey>>;

const blankToNull = (s: string | null | undefined): string | null => {
  const t = s?.trim() ?? '';
  return t === '' ? null : t;
};

/** The draft a stored address starts from: the city shows its name in `lang` (the English name in English when there is one). */
export function draftOf(h: HomeAddress | null | undefined, lang: Lang): AddressDraft {
  if (!h) return EMPTY_ADDRESS;
  const city = h.city_code === null ? '' : ((lang === 'en' && h.city_en !== null ? h.city_en : h.city_he) ?? '');
  return { cityCode: h.city_code, cityText: city, street: h.street ?? '', houseNumber: h.house_number ?? '' };
}

/** The three values as the shared rules read them: trimmed, a blank one is null. */
export function valuesOf(d: AddressDraft): AddressValues {
  return { city_code: d.cityCode, street: blankToNull(d.street), house_number: blankToNull(d.houseNumber) };
}

/** The stored address as the same three values (null: none). */
function storedValues(h: HomeAddress | null | undefined): AddressValues {
  return h
    ? { city_code: h.city_code, street: blankToNull(h.street), house_number: blankToNull(h.house_number) }
    : { city_code: null, street: null, house_number: null };
}

/** The request object, or null when the whole address is empty (the address is cleared). */
export function bodyOf(d: AddressDraft): HomeAddressInput | null {
  const v = valuesOf(d);
  if (v.city_code === null && v.street === null && v.house_number === null) return null;
  return { city_code: v.city_code, street: v.street, house_number: v.house_number };
}

/** City text that was typed and not picked (typing after a pick clears the code). */
export const cityUnpicked = (d: AddressDraft): boolean => d.cityCode === null && d.cityText.trim() !== '';

/**
 * Text that was typed and not picked becomes the one locality it names exactly (by search key); anything else stays
 * unpicked, and `addressErrors` then says so. A list that is not loaded picks nothing. Returns `d` itself when nothing changes.
 */
export function withExactCity(d: AddressDraft, list: readonly Locality[] | null): AddressDraft {
  if (!cityUnpicked(d) || list === null) return d;
  const found = exactLocality(list, d.cityText);
  return found === null ? d : { ...d, cityCode: found.code };
}

/**
 * The errors of `d`, keyed by the wire name; each is `details.required`. An address equal to `stored` is left as it is (it
 * may be a street with no city from before the city existed). Empty: nothing to fix.
 */
export function addressErrors(d: AddressDraft, stored: HomeAddress | null | undefined): AddressErrors {
  const out: AddressErrors = {};
  const v = valuesOf(d);
  for (const f of missingAddressFields(v, storedValues(stored))) out[f] = 'details.required';
  if (cityUnpicked(d)) out.city_code = 'details.required';
  if (v.street !== null && !isStreet(v.street)) out.street = 'details.required';
  if (v.house_number !== null && !isHouseNumber(v.house_number)) out.house_number = 'details.required';
  return out;
}

/** True when saving `d` would write nothing new: the values equal the stored ones and no city text waits to be picked. */
export function sameAddress(d: AddressDraft, stored: HomeAddress | null | undefined): boolean {
  const a = valuesOf(d);
  const b = storedValues(stored);
  return a.city_code === b.city_code && a.street === b.street && a.house_number === b.house_number && !cityUnpicked(d);
}
