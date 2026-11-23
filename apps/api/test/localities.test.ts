import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMemberActor,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { testApp, tokenFor } from './support/harness.js';

// D507: GET /localities, the government's list of Israeli localities the home address is picked from. Global reference
// data, like the observances: any signed-in account reads it, and nothing in it depends on who asks.

const { app, db } = testApp();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let member: Actor;
let staff: Actor;
let pending: Actor;
let count: number;

beforeAll(async () => {
  const b = await seedBranch();
  member = await seedMemberActor(b);
  staff = await seedStaffActor(b, 'trainer');
  pending = await seedVerifiedActor();
  count = Number((await owner`select count(*)::int as n from app.localities`)[0]!['n']);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function get(actor: Actor | undefined, role: string | null = null) {
  const headers: Record<string, string> = {};
  if (actor !== undefined) headers['authorization'] = `Bearer ${await tokenFor(actor)}`;
  if (role !== null) headers['x-acting-role'] = role;
  const res = await app.request('/api/v1/localities', { headers });
  return { status: res.status, body: (await res.json()) as Json };
}

describe('GET /localities', () => {
  it('a member, a staff account with no acting role and a pending account each get the whole list', async () => {
    expect(count).toBe(1316);
    for (const [name, who, role] of [['member', member, 'member'], ['staff', staff, null], ['pending', pending, null]] as const) {
      const res = await get(who, role);
      expect(res.status, `${name} ${JSON.stringify(res.body).slice(0, 200)}`).toBe(200);
      const list = res.body['data']['localities'] as Json[];
      expect(list, name).toHaveLength(count);
      expect(list.find((l) => l['code'] === 3000), name).toMatchObject({ code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' });
    }
  });

  it('a row carries exactly code, name_he and name_en (null when the list has no English name)', async () => {
    const list = (await get(member, 'member')).body['data']['localities'] as Json[];
    for (const l of list) expect(Object.keys(l).sort()).toEqual(['code', 'name_en', 'name_he']);
    expect(list.filter((l) => l['name_en'] === null)).toHaveLength(27);
  });

  it('is ordered by the Hebrew name in code-point order, then by code', async () => {
    const list = (await get(member, 'member')).body['data']['localities'] as Json[];
    const sorted = [...list].sort((a, b) => {
      const x = Buffer.from(a['name_he'] as string);
      const y = Buffer.from(b['name_he'] as string);
      return Buffer.compare(x, y) || (a['code'] as number) - (b['code'] as number);
    });
    expect(list).toEqual(sorted);
  });

  it('no token is 401', async () => {
    expect((await get(undefined)).status).toBe(401);
  });
});
