import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CITY_MATCH_MAX, exactLocality, localityName, matchLocalities, searchKey } from '../src/localities.js';

/** The cases live in `locality-vectors.json`, which the Kotlin port reads too: a new case goes in that file. */
type Case<I, O> = { in: I; out: O };
type Row = { code: number; name_he: string; name_en: string | null };
const V = JSON.parse(readFileSync(new URL('./locality-vectors.json', import.meta.url), 'utf8')) as {
  localityName: Case<{ locality: Row; lang: 'he' | 'en' }, string>[];
  matchLocalities: Case<{ list: Row[]; query: string; lang: 'he' | 'en'; limit: number | null }, number[]>[];
  exactLocality: Case<{ list: Row[]; text: string }, number | null>[];
  searchKey: { input: string; expected: string }[];
};

describe('shared locality rules (vectors)', () => {
  it.each(V.localityName)('localityName $in.lang', (c) => expect(localityName(c.in.locality, c.in.lang)).toBe(c.out));
  it.each(V.matchLocalities)('matchLocalities $in.query ($in.lang)', (c) => {
    const found =
      c.in.limit === null ? matchLocalities(c.in.list, c.in.query, c.in.lang) : matchLocalities(c.in.list, c.in.query, c.in.lang, c.in.limit);
    expect(found.map((l) => l.code)).toEqual(c.out);
  });
  it.each(V.exactLocality)('exactLocality $in.text', (c) => expect(exactLocality(c.in.list, c.in.text)?.code ?? null).toBe(c.out));
});

describe('searchKey', () => {
  it('the vectors file has search-key cases', () => expect(V.searchKey.length).toBeGreaterThan(0));
  it.each(V.searchKey ?? [])('searchKey $input', (c) => expect(searchKey(c.input)).toBe(c.expected));
  it('the match cap is 50', () => expect(CITY_MATCH_MAX).toBe(50));
});
