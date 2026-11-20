import { describe, expect, it } from 'vitest';
import { PUBLIC_FIELDS, leftovers } from '../src/staging.js';
import { STAGING } from '../src/spec.js';

/** What the verification reads back when the branch holds exactly the made-up values and every other field is empty. */
function clean(): Record<string, unknown> {
  return {
    organization_name: STAGING.orgName,
    name_he: STAGING.nameHe,
    name_en: STAGING.nameEn,
    whatsapp_phone_e164: STAGING.whatsapp,
    address_he: STAGING.addressHe,
    address_en: STAGING.addressEn,
    latitude: null,
    longitude: null,
    google_place_id: null,
    location_verified_by_staff_id: null,
    location_verified_at: null,
    reception_phone_e164: null,
    customer_service_phone_e164: null,
    background_media_id: null,
    gallery: [],
    background_object_path: null,
    background_content_type: null,
    background_byte_size: null,
    background_small_object_path: null,
  };
}

describe('leftovers', () => {
  it('finds nothing in a record that holds exactly the made-up values and empties', () => {
    expect(leftovers(clean(), STAGING)).toEqual([]);
  });

  it('covers every field of the record above and nothing else', () => {
    expect([...PUBLIC_FIELDS].sort()).toEqual(Object.keys(clean()).sort());
  });

  it.each([...PUBLIC_FIELDS])('names %s when only that field holds another value', (name) => {
    const found = clean();
    found[name] = name === 'gallery' ? ['00000000-0000-4000-8000-000000000001'] : name === 'background_byte_size' ? 1234 : 'real value';
    expect(leftovers(found, STAGING)).toEqual([name]);
  });

  it('names a field that is missing from the record', () => {
    const found = clean();
    delete found['google_place_id'];
    expect(leftovers(found, STAGING)).toEqual(['google_place_id']);
  });
});
