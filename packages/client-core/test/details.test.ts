import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ageOn,
  formForGender,
  isBirthDate,
  isEmail,
  houseNumberInput,
  isHouseNumber,
  isStreet,
  lockedDetails,
  missingAddressFields,
  missingDetails,
  requiredAddressFields,
  tenure,
  workoutLine,
} from '../src/details.js';
import type { AddressField, AddressValues } from '../src/details.js';

/** The cases live in `details-vectors.json`, which the Kotlin port reads too: a new case goes in that file. */
type Case<I, O> = { in: I; out: O };
const V = JSON.parse(readFileSync(new URL('./details-vectors.json', import.meta.url), 'utf8')) as {
  ageOn: Case<{ birth: string; today: string }, number>[];
  isBirthDate: Case<{ s: string; today: string }, boolean>[];
  isEmail: Case<{ s: string }, boolean>[];
  isStreet: Case<{ s: string }, boolean>[];
  isHouseNumber: Case<{ s: string }, boolean>[];
  houseNumberInput: Case<{ s: string }, string>[];
  requiredAddressFields: Case<{ a: AddressValues }, AddressField[]>[];
  missingAddressFields: Case<{ a: AddressValues; stored: AddressValues | null }, AddressField[]>[];
  formForGender: Case<{ g: Parameters<typeof formForGender>[0] }, ReturnType<typeof formForGender>>[];
  missingDetails: Case<{ kind: Parameters<typeof missingDetails>[0]; d: Parameters<typeof missingDetails>[1] }, string[]>[];
  workoutLine: Case<{ credit: Parameters<typeof workoutLine>[0]; couples: Parameters<typeof workoutLine>[1] }, unknown[]>[];
  tenure: Case<{ started: string | null; today: string }, { years: number; months: number } | null>[];
};

describe('shared details rules (vectors)', () => {
  it.each(V.ageOn)('ageOn $in', (c) => expect(ageOn(c.in.birth, c.in.today)).toBe(c.out));
  it.each(V.isBirthDate)('isBirthDate $in', (c) => expect(isBirthDate(c.in.s, c.in.today)).toBe(c.out));
  it.each(V.isEmail)('isEmail case', (c) => expect(isEmail(c.in.s)).toBe(c.out));
  it.each(V.isStreet)('isStreet case', (c) => expect(isStreet(c.in.s)).toBe(c.out));
  it.each(V.isHouseNumber)('isHouseNumber case', (c) => expect(isHouseNumber(c.in.s)).toBe(c.out));
  it.each(V.houseNumberInput)('houseNumberInput case', (c) => expect(houseNumberInput(c.in.s)).toBe(c.out));
  it.each(V.requiredAddressFields)('requiredAddressFields case', (c) => expect(requiredAddressFields(c.in.a)).toEqual(c.out));
  it.each(V.missingAddressFields)('missingAddressFields case', (c) =>
    expect(missingAddressFields(c.in.a, c.in.stored)).toEqual(c.out),
  );
  it.each(V.formForGender)('formForGender $in', (c) => expect(formForGender(c.in.g)).toBe(c.out));
  it.each(V.missingDetails)('missingDetails $in.kind', (c) => expect(missingDetails(c.in.kind, c.in.d)).toEqual(c.out));
  it.each(V.workoutLine)('workoutLine $in', (c) => expect(workoutLine(c.in.credit, c.in.couples)).toEqual(c.out));
  it.each(V.tenure)('tenure $in', (c) => expect(tenure(c.in.started, c.in.today)).toEqual(c.out));
});

describe('lockedDetails (D467: a reopened form only fills what is empty)', () => {
  const full = {
    name_he: 'דנה לוי',
    name_en: 'Dana Levi',
    gender: 'female',
    birth_date: '1990-05-17',
    email: null,
  };

  it('locks nothing on a first form, whatever the record holds', () => {
    expect(lockedDetails(false, full)).toEqual([]);
  });

  it('locks every held name, gender and birth date once confirmed', () => {
    expect(lockedDetails(true, full)).toEqual(['name_he', 'name_en', 'gender', 'birth_date']);
  });

  it('leaves an empty field open and never locks email or the home address', () => {
    expect(lockedDetails(true, { ...full, name_en: null, birth_date: null, email: 'a@b.co' })).toEqual(['name_he', 'gender']);
    expect(lockedDetails(true, { ...full, name_he: null, name_en: null, gender: null, birth_date: null })).toEqual([]);
  });
});
