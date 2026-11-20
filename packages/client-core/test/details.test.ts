import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ageOn, formForGender, isBirthDate, isEmail, isHomeAddress, missingDetails, workoutLine } from '../src/details.js';

/** The cases live in `details-vectors.json`, which the Kotlin port reads too: a new case goes in that file. */
type Case<I, O> = { in: I; out: O };
const V = JSON.parse(readFileSync(new URL('./details-vectors.json', import.meta.url), 'utf8')) as {
  ageOn: Case<{ birth: string; today: string }, number>[];
  isBirthDate: Case<{ s: string; today: string }, boolean>[];
  isEmail: Case<{ s: string }, boolean>[];
  isHomeAddress: Case<{ s: string }, boolean>[];
  formForGender: Case<{ g: Parameters<typeof formForGender>[0] }, ReturnType<typeof formForGender>>[];
  missingDetails: Case<{ kind: Parameters<typeof missingDetails>[0]; d: Parameters<typeof missingDetails>[1] }, string[]>[];
  workoutLine: Case<{ credit: Parameters<typeof workoutLine>[0]; couples: Parameters<typeof workoutLine>[1] }, unknown[]>[];
};

describe('shared details rules (vectors)', () => {
  it.each(V.ageOn)('ageOn $in', (c) => expect(ageOn(c.in.birth, c.in.today)).toBe(c.out));
  it.each(V.isBirthDate)('isBirthDate $in', (c) => expect(isBirthDate(c.in.s, c.in.today)).toBe(c.out));
  it.each(V.isEmail)('isEmail case', (c) => expect(isEmail(c.in.s)).toBe(c.out));
  it.each(V.isHomeAddress)('isHomeAddress case', (c) => expect(isHomeAddress(c.in.s)).toBe(c.out));
  it.each(V.formForGender)('formForGender $in', (c) => expect(formForGender(c.in.g)).toBe(c.out));
  it.each(V.missingDetails)('missingDetails $in.kind', (c) => expect(missingDetails(c.in.kind, c.in.d)).toEqual(c.out));
  it.each(V.workoutLine)('workoutLine $in', (c) => expect(workoutLine(c.in.credit, c.in.couples)).toEqual(c.out));
});
