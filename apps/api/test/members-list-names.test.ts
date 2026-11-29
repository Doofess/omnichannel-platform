import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedMember, seedStaffActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { testApp, tokenFor } from './support/harness.js';

// L16, Task 5: the member list shows each name in the viewer's language, matches either name when searching, and orders and
// pages by the shown name. Synthetic names in both scripts.

const { app, db } = testApp();
let b: Branch;
let managerHe: Actor;
let managerEn: Actor;
const member: Record<'dana' | 'avi' | 'gil' | 'barak' | 'moshe', string> = { dana: '', avi: '', gil: '', barak: '', moshe: '' };

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function setNames(customerId: string, he: string | null, en: string | null): Promise<void> {
  await owner`update app.customers set name_he = ${he}, name_en = ${en} where id = ${customerId}`;
}

beforeAll(async () => {
  b = await seedBranch();
  managerHe = await seedStaffActor(b, 'manager', { write: true });
  managerEn = await seedStaffActor(b, 'manager', { write: true });
  await owner`update app.app_accounts set preferred_language = 'en' where id = ${managerEn.accountId}`;
  const seeds: [keyof typeof member, string | null, string | null][] = [
    ['dana', 'דנה לוי', 'Dana Levi'],
    ['avi', 'אבי כהן', 'Avi Cohen'],
    ['gil', 'גיל', null], // no English name
    ['barak', null, 'Barak Adler'], // no Hebrew name
    ['moshe', 'משה', 'Zed Mark'],
  ];
  for (const [key, he, en] of seeds) {
    const m = await seedMember(b);
    await setNames(m.customerId, he, en);
    member[key] = m.memberId;
  }
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function list(actor: Actor, query = ''): Promise<Json> {
  const res = await app.request(`/api/v1/branches/${b.branchId}/members${query}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': 'manager' },
  });
  const body = (await res.json()) as Json;
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body;
}
const nameOf = (body: Json, id: string): string | undefined => (body['data'] as Json[]).find((r) => r['id'] === id)?.['display_name'];

describe('member list names (L16)', () => {
  it('english_viewer_sees_english_name', async () => {
    const body = await list(managerEn, '?limit=100');
    expect(nameOf(body, member.dana)).toBe('Dana Levi');
    expect(nameOf(body, member.avi)).toBe('Avi Cohen');
    expect(nameOf(body, member.barak)).toBe('Barak Adler');
    // and the Hebrew viewer sees Hebrew first
    const he = await list(managerHe, '?limit=100');
    expect(nameOf(he, member.dana)).toBe('דנה לוי');
    expect(nameOf(he, member.barak)).toBe('Barak Adler');
  });

  it('falls_back_to_hebrew_when_no_english', async () => {
    const body = await list(managerEn, '?limit=100');
    expect(nameOf(body, member.gil)).toBe('גיל');
  });

  it('search_matches_either_name', async () => {
    const ids = (body: Json): string[] => (body['data'] as Json[]).map((r) => r['id'] as string);
    for (const viewer of [managerHe, managerEn]) {
      // an English term finds the member by the English name, a Hebrew term by the Hebrew one, whichever is shown
      expect(ids(await list(viewer, '?search=dana%20lev&limit=100'))).toEqual([member.dana]);
      expect(ids(await list(viewer, `?search=${encodeURIComponent('כהן')}&limit=100`))).toEqual([member.avi]);
      expect(ids(await list(viewer, '?search=BARAK&limit=100'))).toEqual([member.barak]);
      expect(ids(await list(viewer, `?search=${encodeURIComponent('גיל')}&limit=100`))).toEqual([member.gil]);
    }
  });

  it('english_viewer_pages_by_english_name', async () => {
    const mine = new Set(Object.values(member));
    const ours = (body: Json): Json[] => (body['data'] as Json[]).filter((r) => mine.has(r['id'] as string));
    const everything = await list(managerEn, '?limit=100');
    // the order the database gives by the English-first shown name, then id
    const expected = await owner`
      select m.id::text as id from app.member_records m join app.customers c on c.id = m.customer_id
      where m.branch_id = ${b.branchId}
      order by app.name_in(c.name_he, c.name_en, 'en'), m.id`;
    expect(ours(everything).map((r) => r['id'])).toEqual(expected.map((r) => r['id']).filter((id) => mine.has(id as string)));

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Json = await list(managerEn, `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      for (const r of res['data'] as Json[]) seen.push(r['id'] as string);
      cursor = res['page']['next_cursor'];
      pages++;
    } while (cursor !== null && pages < 20);
    expect(new Set(seen).size).toBe(seen.length); // no repeats
    expect(seen).toEqual(expected.map((r) => r['id'])); // no skips, same order
    expect(seen).toHaveLength(5);
  });

  it('orders_by_first_then_last_name (Q1, answer 4)', async () => {
    // A branch of its own, so the five names above keep their pages. The full name is "first last": Dan Levi sorts before
    // Dana Adler only when the space is not ignored; if this fails, the order needs an explicit (first, last) key.
    const own = await seedBranch();
    const viewer = await seedStaffActor(own, 'manager', { write: true });
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${viewer.accountId}`;
    const ids: Record<string, string> = {};
    for (const name of ['Dana Cohen', 'Dan Levi', 'Dana Adler']) {
      const m = await seedMember(own);
      await setNames(m.customerId, null, name);
      ids[name] = m.memberId;
    }
    const res = await app.request(`/api/v1/branches/${own.branchId}/members?limit=100`, {
      headers: { authorization: `Bearer ${await tokenFor(viewer)}`, 'x-acting-role': 'manager' },
    });
    const body = (await res.json()) as Json;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect((body['data'] as Json[]).map((r) => r['display_name'])).toEqual(['Dan Levi', 'Dana Adler', 'Dana Cohen']);
    expect((body['data'] as Json[]).map((r) => r['id'])).toEqual([ids['Dan Levi'], ids['Dana Adler'], ids['Dana Cohen']]);
  });
});
