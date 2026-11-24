import type { HomeAddress, Locality } from '@omni/api-contract';
import { describe, expect, it } from 'vitest';
import {
  addressErrors,
  bodyOf,
  draftOf,
  EMPTY_ADDRESS,
  sameAddress,
  valuesOf,
  withExactCity,
  type AddressDraft,
} from '../../../src/renderer/account/address';

const list: Locality[] = [
  { code: 5000, name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' },
  { code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' },
];
const stored = (over: Partial<HomeAddress> = {}): HomeAddress => ({
  country: 'IL',
  city_code: 3000,
  city_he: 'ירושלים',
  city_en: 'Jerusalem',
  street: 'יפו',
  house_number: '5',
  ...over,
});
const draft = (over: Partial<AddressDraft> = {}): AddressDraft => ({ ...EMPTY_ADDRESS, ...over });

describe('draftOf', () => {
  it('is empty for no address', () => {
    expect(draftOf(null, 'he')).toEqual(EMPTY_ADDRESS);
    expect(draftOf(undefined, 'en')).toEqual(EMPTY_ADDRESS);
  });
  it('shows the city name in the app language, Hebrew when there is no English name', () => {
    expect(draftOf(stored(), 'he')).toEqual({ cityCode: 3000, cityText: 'ירושלים', street: 'יפו', houseNumber: '5' });
    expect(draftOf(stored(), 'en').cityText).toBe('Jerusalem');
    expect(draftOf(stored({ city_en: null }), 'en').cityText).toBe('ירושלים');
  });
  it('a street with no city (before the city existed) has an empty city', () => {
    expect(draftOf(stored({ country: null, city_code: null, city_he: null, city_en: null, house_number: null }), 'he')).toEqual({
      cityCode: null,
      cityText: '',
      street: 'יפו',
      houseNumber: '',
    });
  });
});

describe('valuesOf and bodyOf', () => {
  it('trims and turns blanks into null', () => {
    expect(valuesOf(draft({ cityCode: 3000, cityText: 'ירושלים', street: '  יפו ', houseNumber: ' ' }))).toEqual({ city_code: 3000, street: 'יפו', house_number: null });
  });
  it('an empty address has no body', () => {
    expect(bodyOf(EMPTY_ADDRESS)).toBeNull();
    expect(bodyOf(draft({ street: '   ' }))).toBeNull();
  });
  it('a city alone is sent with the other two as null', () => {
    expect(bodyOf(draft({ cityCode: 5000, cityText: 'x' }))).toEqual({ city_code: 5000, street: null, house_number: null });
  });
  it('the whole address', () => {
    expect(bodyOf(draft({ cityCode: 5000, street: 'דיזנגוף', houseNumber: '12א' }))).toEqual({ city_code: 5000, street: 'דיזנגוף', house_number: '12א' });
  });
});

describe('withExactCity', () => {
  it('picks the one locality the text names exactly, in either language', () => {
    expect(withExactCity(draft({ cityText: 'ירושלים' }), list).cityCode).toBe(3000);
    expect(withExactCity(draft({ cityText: ' jerusalem ' }), list).cityCode).toBe(3000);
    expect(withExactCity(draft({ cityText: 'tel aviv-yafo' }), list).cityCode).toBe(5000);
  });
  it('leaves partial text, picked cities and a missing list alone', () => {
    const partial = draft({ cityText: 'ירוש' });
    expect(withExactCity(partial, list)).toBe(partial);
    const picked = draft({ cityCode: 5000, cityText: 'ירושלים' });
    expect(withExactCity(picked, list)).toBe(picked);
    const typed = draft({ cityText: 'ירושלים' });
    expect(withExactCity(typed, null)).toBe(typed);
  });
});

describe('addressErrors', () => {
  it('an empty address and a city alone have no errors', () => {
    expect(addressErrors(EMPTY_ADDRESS, null)).toEqual({});
    expect(addressErrors(draft({ cityCode: 3000, cityText: 'ירושלים' }), null)).toEqual({});
  });
  it('a street needs a city; a house number needs both', () => {
    expect(addressErrors(draft({ street: 'יפו' }), null)).toEqual({ city_code: 'details.required' });
    expect(addressErrors(draft({ houseNumber: '5' }), null)).toEqual({ city_code: 'details.required', street: 'details.required' });
    expect(addressErrors(draft({ cityCode: 3000, cityText: 'ירושלים', houseNumber: '5' }), null)).toEqual({ street: 'details.required' });
  });
  it('city text that was typed and not picked is an error under the city', () => {
    expect(addressErrors(draft({ cityText: 'ירוש' }), null)).toEqual({ city_code: 'details.required' });
  });
  it('a bad street or house number is details.required under that field', () => {
    expect(addressErrors(draft({ cityCode: 3000, cityText: 'x', street: 'א' }), null)).toEqual({ street: 'details.required' });
    expect(addressErrors(draft({ cityCode: 3000, cityText: 'x', street: 'יפו', houseNumber: 'a b' }), null)).toEqual({ house_number: 'details.required' });
  });
  it('an address equal to the stored one is left alone even when its tree is broken', () => {
    const legacy = stored({ country: null, city_code: null, city_he: null, city_en: null, house_number: null });
    expect(addressErrors(draftOf(legacy, 'he'), legacy)).toEqual({});
    expect(addressErrors(draft({ street: 'יפו', houseNumber: '7' }), legacy)).toEqual({ city_code: 'details.required' });
  });
});

describe('sameAddress', () => {
  it('compares the three values with the stored address', () => {
    expect(sameAddress(draftOf(stored(), 'he'), stored())).toBe(true);
    expect(sameAddress(draft({ cityCode: 3000, street: ' יפו ', houseNumber: '5' }), stored())).toBe(true);
    expect(sameAddress(draft({ cityCode: 3000, street: 'יפו', houseNumber: '6' }), stored())).toBe(false);
    expect(sameAddress(EMPTY_ADDRESS, stored())).toBe(false);
  });
  it('an empty address equals none', () => {
    expect(sameAddress(EMPTY_ADDRESS, null)).toBe(true);
    expect(sameAddress(draft({ street: ' ' }), undefined)).toBe(true);
    expect(sameAddress(draft({ street: 'יפו' }), null)).toBe(false);
  });
  it('city text that waits to be picked is a change', () => {
    expect(sameAddress(draft({ cityText: 'ירוש' }), null)).toBe(false);
  });
});
