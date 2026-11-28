import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  randomPhone,
  seedBranchIn,
  seedMember,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { at, MON, seedBookingWorld, SUNDAY, type BookingWorld, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// S31 (D538, D539): GET /branches/{branch_id}/appointment-search over HTTP against the real database. One list of hits:
// the confirmed appointments the acting role may see (row security) and, for tours.read, the confirmed tours that are not
// erased; the upcoming part first (soonest first), then the past part (most recent first). Synthetic names, phones and
// numbers only. Time is pinned (Sunday 2027-01-03 08:00 local; January is standard time, +02:00).

const NOW = '2027-01-03T06:00:00Z';
let clock = NOW;
const { app, db } = testApp({ now: () => new Date(clock) });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const WED = '2027-01-06';
const THU = '2027-01-07';
// one id below and one above any random id, new on every run (the local database keeps its rows)
const tail = randomUUID().slice(24);
const LOW_ID = `00000000-0000-4000-8000-${tail}`;
const HIGH_ID = `ffffffff-ffff-4fff-8fff-${tail}`;

let w: BookingWorld;
let recA: Person; // Ronit Shemesh
let recB: Person; // Yair Dagan
let other: { branchId: string; meetingId: string };
const ids: Record<string, string> = {};
let phoneA = '';

const enc = (s: string): string => encodeURIComponent(s);

async function search(actor: Actor, role: string, term: string | null, extra = ''): Promise<Res> {
  const q = (term === null ? '' : `search=${enc(term)}`) + (extra === '' ? '' : (term === null ? '' : '&') + extra);
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointment-search${q === '' ? '' : '?' + q}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const hitId = (h: Json): string => (h['kind'] === 'tour' ? h['tour']['id'] : h['appointment']['id']);
async function found(actor: Actor, role: string, term: string, extra = ''): Promise<string[]> {
  const r = await search(actor, role, term, extra);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body['data'] as Json[]).map(hitId);
}

/** The documented order of a set of rows, worked out from the tables: upcoming by (starts, id), then past, most recent first. */
async function order(rowIds: string[], now = NOW): Promise<string[]> {
  const rows = await owner`
    select id::text as id, starts_at, ends_at from app.appointments where id = any(${rowIds}::uuid[])
    union all
    select id::text as id, starts_at, ends_at from app.tours where id = any(${rowIds}::uuid[])`;
  const cut = Date.parse(now);
  const rec = rows.map((r) => ({ id: r['id'] as string, s: (r['starts_at'] as Date).getTime(), e: (r['ends_at'] as Date).getTime() }));
  const cmp = (a: (typeof rec)[0], b: (typeof rec)[0]): number => a.s - b.s || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const up = rec.filter((r) => r.e > cut).sort(cmp);
  const past = rec.filter((r) => r.e <= cut).sort((a, b) => -cmp(a, b));
  return [...up, ...past].map((r) => r.id);
}

async function nameStaff(staffId: string, he: string, en: string): Promise<void> {
  await owner`update app.staff_members set name_he = ${he}, name_en = ${en} where id = ${staffId}`;
}
async function nameMember(m: { memberId: string }, he: string, en: string, clientNumber: string): Promise<void> {
  const [row] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`;
  const customerId = row!['c'] as string;
  await owner`update app.customers set name_he = ${he}, name_en = ${en} where id = ${customerId}`;
  await owner`update app.customer_numbers set client_number = ${clientNumber} where customer_id = ${customerId}`;
}
const phoneOf = async (memberId: string): Promise<string> =>
  (await owner`select phone_e164 from app.member_records where id = ${memberId}`)[0]!['phone_e164'] as string;

let pastPeriod = '';
async function meeting(memberId: string, startsAt: string, typeId = w.typeC): Promise<string> {
  return bookConsultantMeeting(owner, w.b, {
    memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId,
    periodId: startsAt < '2027-01-01' ? pastPeriod : w.perC1, startsAt, minutes: 30,
    accountId: w.consultant.accountId,
  });
}

type TourOpts = { id?: string; giver: Person; startsAt: string; name?: string | null; over?: Record<string, unknown> };
async function tour(o: TourOpts): Promise<string> {
  const id = o.id ?? randomUUID();
  const starts = new Date(o.startsAt);
  const erased = o.name === null;
  await owner`insert into app.tours ${owner({
    id,
    organization_id: w.b.orgId,
    branch_id: w.b.branchId,
    giver_staff_id: o.giver.staffId,
    starts_at: starts.toISOString(),
    ends_at: new Date(starts.getTime() + 600_000).toISOString(),
    guest_name: erased ? null : (o.name ?? 'Maya Peretz'),
    guest_phone_e164: erased ? null : randomPhone(),
    ...(erased ? { guest_erased_at: new Date('2026-12-30T00:00:00Z').toISOString() } : {}),
    created_by_account_id: o.giver.accountId,
    created_by_staff_id: o.giver.staffId,
    created_by_role: 'receptionist',
    ...(o.over ?? {}),
  })}`;
  return id;
}

beforeAll(async () => {
  w = await seedBookingWorld();
  recA = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
  recB = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
  await nameStaff(w.trainerA.staffId, 'נועם אלון', 'Noam Alon');
  await nameStaff(w.trainerB.staffId, 'בועז‎ כרמל', 'Boaz‎ Carmel'); // stored as pasted, with direction marks
  await nameStaff(w.consultant.staffId, 'ענת ברק', 'Anat Barak');
  await nameStaff(w.manager.staffId, 'מור נחום', 'Mor Nachum');
  await nameStaff(w.receptionist.staffId, 'שלי גל', 'Shelly Gal');
  await nameStaff(recA.staffId, 'רונית שמש', 'Ronit Shemesh');
  await nameStaff(recB.staffId, 'יאיר דגן', 'Yair Dagan');
  await nameMember(w.mA, 'דנה לוי', 'Dana Levi', '70001');
  await nameMember(w.mOther, 'אבי כהן', 'Avi Cohen', '70002');
  await nameMember(w.mB, 'גיל ברוך', 'Gil Baruch', '80001');
  await nameMember(w.mNone, 'מאיה פרץ', 'Maya Peretz', '80002');
  phoneA = await phoneOf(w.mA.memberId);

  pastPeriod = await seedPeriod(w.b, w.profC, '2026-12-27');
  // a type of its own, so a type term finds only its meetings
  const mobility = await seedType(w.b, 'consultant_meeting', 30);
  await owner`update app.appointment_types set name_he = 'ניידות', name_en = 'Mobility' where id = ${mobility}`;
  ids['mobility'] = await meeting(w.mA.memberId, at(THU, '10:00'), mobility);
  ids['u1'] = await meeting(w.mNone.memberId, at(WED, '10:00'));
  ids['p1'] = await meeting(w.mNone.memberId, at('2026-12-30', '10:00'));
  const omer = await seedMember(w.b);
  await nameMember(omer, 'עומר צור', 'Omer Zur', '90001');
  ids['p2'] = await meeting(omer.memberId, at('2026-12-29', '10:00'));
  ids['p3'] = await meeting(w.mNone.memberId, at('2026-12-28', '10:00'));
  ids['cancelledMeeting'] = await meeting(w.mNone.memberId, at(WED, '15:00'));
  await owner`
    update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'cancelled in test', version = version + 1
    where id = ${ids['cancelledMeeting']!}`;

  // tours: two at the start of mNone's consultant meeting (one id below any random id, one above), a past one, a future
  // one, a cancelled one, an erased one and one that ended more than 90 days ago
  ids['tLow'] = await tour({ id: LOW_ID, giver: recA, startsAt: at(MON, '14:00') });
  ids['tHigh'] = await tour({ id: HIGH_ID, giver: recB, startsAt: at(MON, '14:00') });
  ids['tPast'] = await tour({ giver: recA, startsAt: at('2026-12-29', '12:00') });
  ids['tFuture'] = await tour({ giver: recA, startsAt: at(THU, '11:00') });
  ids['tCancelled'] = await tour({
    giver: recB, startsAt: at(THU, '12:00'), name: 'Cancelled Guest',
    over: { status: 'cancelled', cancelled_at: NOW, cancelled_by_staff_id: recB.staffId, cancel_reason: 'other' },
  });
  ids['tErased'] = await tour({ giver: recB, startsAt: at('2026-12-28', '12:00'), name: null });
  ids['tOld'] = await tour({ giver: recB, startsAt: at('2026-09-01', '12:00'), name: 'Old Guest' });

  // another branch of the same organization: a member named alike, a meeting of the same type name
  const b2 = await seedBranchIn(w.b.orgId);
  await seedRegularHours(b2);
  const prov = await seedProvider(b2, 'consultant');
  const type2 = await seedType(b2, 'consultant_meeting', 30);
  const m2 = await seedMember(b2);
  await owner`update app.customers set name_he = 'דנה לוי', name_en = 'Dana Levi' where id = ${m2.customerId}`;
  const period2 = await seedPeriod(b2, prov.profileId, SUNDAY);
  const meeting2 = await bookConsultantMeeting(owner, b2, {
    memberId: m2.memberId, staffId: prov.staffId, profileId: prov.profileId, typeId: type2, periodId: period2,
    startsAt: at(MON, '10:00'), minutes: 30, accountId: w.consultant.accountId,
  });
  other = { branchId: b2.branchId, meetingId: meeting2 };
}, 180_000);
afterAll(async () => {
  clock = NOW;
  await db.$client.end({ timeout: 1 });
});

const a = (k: keyof BookingWorld['appts']): string => w.appts[k];
/** mA's confirmed appointments, in the documented order. */
const mineOfA = (): Promise<string[]> => order([a('past'), a('aMine'), ids['mobility']!]);

describe('GET /appointment-search', () => {
  it("a manager finds a member's appointments by Hebrew name, English name, phone in local, +972 and 00972 form with dashes, and gym number prefix", async () => {
    const want = await mineOfA();
    expect(want).toHaveLength(3);
    const local = '0' + phoneA.slice(4);
    const terms = [
      'דנה לוי', 'דנה', 'לוי', 'Dana Levi', 'dana lev', 'LEVI',
      phoneA, `+972 ${phoneA.slice(4, 6)}-${phoneA.slice(6)}`, `00972-${phoneA.slice(4, 6)}-${phoneA.slice(6)}`,
      local, `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`,
      '70001',
    ];
    for (const term of terms) expect(await found(w.manager, 'manager', term), term).toEqual(want);
    // the gym number is a prefix: 700 finds the members numbered 70001 and 70002
    const prefix = await found(w.manager, 'manager', '700');
    expect(prefix).toEqual(await order([...want, a('aOther')]));
  });

  it("a manager finds appointments by the trainer's or consultant's name in either language and by the type's name in either language", async () => {
    const trainerA = await order([a('past'), a('aOther'), a('aMine')]);
    for (const term of ['נועם', 'Noam Alon', 'alon', 'אלון']) expect(await found(w.manager, 'manager', term), term).toEqual(trainerA);
    const cons = await order([a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!, ids['mobility']!]);
    for (const term of ['ענת', 'Anat Barak', 'BARAK'.toLowerCase()]) expect(await found(w.manager, 'manager', term), term).toEqual(cons);
    for (const term of ['ניידות', 'Mobility', 'mobil']) expect(await found(w.manager, 'manager', term), term).toEqual([ids['mobility']]);
    const testType = await order([a('past'), a('aOther'), a('aMine'), a('bOne'), a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!]);
    for (const term of ['Test type', 'סוג בדיקה']) expect(await found(w.manager, 'manager', term), term).toEqual(testType);
  });

  it('a pasted name with direction marks finds the same appointments as the plain name', async () => {
    const want = await mineOfA();
    expect(await found(w.manager, 'manager', '‫דנה לוי‬')).toEqual(want);
    expect(await found(w.manager, 'manager', '‏Dana‎ Levi')).toEqual(want);
    expect(await found(w.manager, 'manager', 'Da​na Le⁠vi')).toEqual(want);
    // a name stored with its marks is found by the plain term
    const trainerB = await order([a('bOne')]);
    expect(await found(w.manager, 'manager', 'Boaz Carmel')).toEqual(trainerB);
    expect(await found(w.manager, 'manager', 'בועז כרמל')).toEqual(trainerB);
    // % and _ are literal
    expect(await found(w.manager, 'manager', '%%')).toEqual([]);
    expect(await found(w.manager, 'manager', 'D_na')).toEqual([]);
  });

  it('hits run upcoming soonest first, then past most recent first, each with its upcoming flag', async () => {
    const r = await search(w.manager, 'manager', 'Test type');
    expect(r.status).toBe(200);
    const hits = r.body['data'] as Json[];
    const want = await order([a('past'), a('aOther'), a('aMine'), a('bOne'), a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!]);
    expect(hits.map(hitId)).toEqual(want);
    expect(hits.map((h) => h['upcoming'])).toEqual([true, true, true, true, true, false, false, false, false]);
    expect(hits.every((h) => h['kind'] === 'appointment' && h['tour'] === undefined)).toBe(true);
    // the same document listAppointments returns
    const list = await app.request(`/api/v1/branches/${w.b.branchId}/appointments?view=all&limit=100`, {
      headers: { authorization: `Bearer ${await tokenFor(w.manager)}`, 'x-acting-role': 'manager' },
    });
    const docs = ((await list.json()) as Json)['data'] as Json[];
    for (const h of hits) expect(h['appointment']).toEqual(docs.find((d) => d['id'] === hitId(h)));
    expect(r.body['page']['as_of']).toBe(NOW);
    expect(r.body['page']['has_more']).toBe(false);
    expect(r.body['page']['next_cursor']).toBeNull();
  });

  it('paging with limit 2 gives every hit once across the part boundary', async () => {
    const want = await order([a('past'), a('aOther'), a('aMine'), a('bOne'), a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!]);
    const pages = async (limit: number): Promise<{ sizes: number[]; all: string[] }> => {
      const sizes: number[] = [];
      const all: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const r: Res = await search(w.manager, 'manager', 'Test type', `limit=${limit}${cursor === null ? '' : '&cursor=' + enc(cursor)}`);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        const part = (r.body['data'] as Json[]).map(hitId);
        sizes.push(part.length);
        all.push(...part);
        if (!r.body['page']['has_more']) {
          expect(r.body['page']['next_cursor']).toBeNull();
          return { sizes, all };
        }
        expect(typeof r.body['page']['next_cursor']).toBe('string');
        cursor = r.body['page']['next_cursor'];
      }
      throw new Error('paging did not end');
    };
    // 5 upcoming and 4 past: limit 2 ends a page in the middle of the boundary (the third page holds both parts), limit 5
    // ends the first page exactly at the last upcoming hit, limit 3 ends the last page exactly at the last hit
    expect(await pages(2)).toEqual({ sizes: [2, 2, 2, 2, 1], all: want });
    expect(await pages(5)).toEqual({ sizes: [5, 4], all: want });
    expect(await pages(3)).toEqual({ sizes: [3, 3, 3], all: want });
    expect(await pages(1)).toMatchObject({ all: want });
    expect((await pages(9)).sizes).toEqual([9]);
  });

  it('a tour and an appointment at the same start are both listed once, in (starts_at, id) order', async () => {
    const want = await order([ids['tLow']!, ids['tHigh']!, a('cOne'), ids['u1']!, ids['tFuture']!, ids['p1']!, ids['tPast']!, ids['p3']!]);
    expect(want.slice(0, 3)).toEqual([ids['tLow'], a('cOne'), ids['tHigh']]);
    const r = await search(w.manager, 'manager', 'Maya');
    expect(r.status).toBe(200);
    const hits = r.body['data'] as Json[];
    expect(hits.map(hitId)).toEqual(want);
    expect(hits.map((h) => `${h['kind']}:${h['upcoming']}`)).toEqual([
      'tour:true', 'appointment:true', 'tour:true', 'appointment:true', 'tour:true',
      'appointment:false', 'tour:false', 'appointment:false',
    ]);
    const t = hits[0]!;
    expect(t['appointment']).toBeUndefined();
    expect(t['tour']).toMatchObject({ id: LOW_ID, status: 'confirmed', giver_name: 'רונית שמש' });
    // the same tour document the tours list returns
    const tl = await app.request(`/api/v1/branches/${w.b.branchId}/tours?from=2026-12-28T00:00:00Z&to=2027-01-10T00:00:00Z&limit=100`, {
      headers: { authorization: `Bearer ${await tokenFor(w.manager)}`, 'x-acting-role': 'manager' },
    });
    const tours = ((await tl.json()) as Json)['data'] as Json[];
    for (const h of hits.filter((x) => x['kind'] === 'tour')) expect(h['tour']).toEqual(tours.find((d) => d['id'] === hitId(h)));
    // and the same order across pages of 1
    const got: string[] = [];
    let cursor: string | null = null;
    do {
      const p: Res = await search(w.manager, 'manager', 'Maya', `limit=1${cursor === null ? '' : '&cursor=' + enc(cursor)}`);
      got.push(...(p.body['data'] as Json[]).map(hitId));
      cursor = p.body['page']['next_cursor'];
    } while (cursor !== null);
    expect(got).toEqual(want);
  });

  it('cancelled appointments and cancelled tours never appear', async () => {
    for (const term of ['Dana', 'Maya', 'Test type', 'Cancelled Guest', 'Dagan']) {
      const got = await found(w.manager, 'manager', term);
      expect(got, term).not.toContain(a('aCancelled'));
      expect(got, term).not.toContain(ids['cancelledMeeting']);
      expect(got, term).not.toContain(ids['tCancelled']);
    }
    expect(await found(w.manager, 'manager', 'Cancelled Guest')).toEqual([]);
  });

  it("a trainer finds only their own appointments (a term that names another trainer's trainee finds none of that trainer's sessions)", async () => {
    const own = await order([a('past'), a('aOther'), a('aMine')]);
    expect(await found(w.trainerA, 'trainer', 'Test type')).toEqual(own);
    // a trainee's name finds the trainee's appointments row security shows the trainer, and nobody else's
    const mine = await mineOfA();
    const ofDana = await found(w.trainerA, 'trainer', 'Dana');
    expect(ofDana).toEqual(expect.arrayContaining([a('past'), a('aMine')]));
    expect(ofDana.every((id) => mine.includes(id))).toBe(true);
    expect(await found(w.trainerA, 'trainer', 'Gil Baruch')).toEqual([]);
    expect(await found(w.trainerA, 'trainer', 'Boaz')).toEqual([]);
    // the consultant's meetings are found only where row security shows the trainer one: a current trainee's
    expect(await found(w.trainerA, 'trainer', 'Anat Barak')).toEqual([ids['mobility']]);
    // no tours, even when a tour's guest name matches
    expect(await found(w.trainerA, 'trainer', 'Maya')).toEqual([]);
    expect(await found(w.trainerB, 'trainer', 'Gil')).toEqual([a('bOne')]);
    expect(await found(w.trainerB, 'trainer', 'Omer')).toEqual([]);
  });

  it("a receptionist finds consultant meetings and tours, never a trainer's session", async () => {
    const meetings = await order([a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!, ids['mobility']!]);
    expect(await found(w.receptionist, 'receptionist', 'Test type')).toEqual(await order([a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!]));
    expect(await found(w.receptionist, 'receptionist', 'Anat')).toEqual(meetings);
    expect(await found(w.receptionist, 'receptionist', 'Dana')).toEqual([ids['mobility']]);
    expect(await found(w.receptionist, 'receptionist', 'Noam')).toEqual([]);
    expect(await found(w.receptionist, 'receptionist', 'Maya')).toEqual(await order([ids['tLow']!, ids['tHigh']!, a('cOne'), ids['u1']!, ids['tFuture']!, ids['p1']!, ids['tPast']!, ids['p3']!]));
  });

  it('a consultant finds no tours', async () => {
    const got = await found(w.consultant, 'consultant', 'Maya');
    expect(got).toEqual(await order([a('cOne'), ids['u1']!, ids['p1']!, ids['p3']!]));
    expect(await found(w.consultant, 'consultant', 'Ronit')).toEqual([]);
    // row security shows a consultant its own meetings, so a trainer's session is not found
    expect(await found(w.consultant, 'consultant', 'Gil Baruch')).toEqual([]);
  });

  it('an appointment in another branch of the organization never matches', async () => {
    for (const term of ['Dana Levi', 'דנה לוי', 'Test type']) {
      expect(await found(w.manager, 'manager', term), term).not.toContain(other.meetingId);
    }
    expect(await found(w.manager, 'manager', 'Dana Levi')).toEqual(await mineOfA());
  });

  it("a tour is found by the guest's name, the guest's phone and the giver's name while kept, and never once erased or 90 days ended", async () => {
    const phone = (await owner`select guest_phone_e164 from app.tours where id = ${ids['tFuture']!}`)[0]!['guest_phone_e164'] as string;
    expect(await found(w.receptionist, 'receptionist', 'Peretz')).toEqual(
      await order([ids['tLow']!, ids['tHigh']!, a('cOne'), ids['u1']!, ids['tFuture']!, ids['p1']!, ids['tPast']!, ids['p3']!]),
    );
    const local = '0' + phone.slice(4);
    for (const term of [phone, local, `${local.slice(0, 3)}-${local.slice(3)}`]) {
      expect(await found(w.receptionist, 'receptionist', term), term).toEqual([ids['tFuture']]);
    }
    // the giver's name finds that giver's kept tours only: not the cancelled, erased or 90-day-old ones of the other giver
    expect(await found(w.manager, 'manager', 'Shemesh')).toEqual(await order([ids['tLow']!, ids['tFuture']!, ids['tPast']!]));
    expect(await found(w.manager, 'manager', 'רונית שמש')).toEqual(await order([ids['tLow']!, ids['tFuture']!, ids['tPast']!]));
    expect(await found(w.manager, 'manager', 'Dagan')).toEqual([ids['tHigh']]);
    expect(await found(w.manager, 'manager', 'Old Guest')).toEqual([]);
    // a tour a day short of 90 days stays: 2026-10-05 is 90 days before the clock
    const edge = await tour({ giver: recA, startsAt: at('2026-10-06', '12:00'), name: 'Edge Guest' });
    expect(await found(w.manager, 'manager', 'Edge Guest')).toEqual([edge]);
    await tour({ giver: recA, startsAt: at('2026-10-04', '12:00'), name: 'Edge Gone' });
    expect(await found(w.manager, 'manager', 'Edge Gone')).toEqual([]);
  });

  it("a member finds their own appointments by the trainer's name and by type, never another member's", async () => {
    // a member reads the provider's name in the member's own language, so each finds the trainer by the shown name
    expect(await found(w.mA, 'member', 'נועם')).toEqual(await order([a('past'), a('aMine')]));
    expect(await found(w.mA, 'member', 'נועם אלון')).toEqual(await order([a('past'), a('aMine')]));
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${w.mOther.accountId}`;
    expect(await found(w.mOther, 'member', 'Noam Alon')).toEqual([a('aOther')]);
    expect(await found(w.mA, 'member', 'Test type')).toEqual(await order([a('past'), a('aMine')]));
    expect(await found(w.mA, 'member', 'Mobility')).toEqual([ids['mobility']]);
    expect(await found(w.mA, 'member', 'ענת')).toEqual([ids['mobility']]);
    const r = await search(w.mA, 'member', 'Test type');
    expect((r.body['data'] as Json[]).map((h) => h['upcoming'])).toEqual([true, false]);
    // another member's trainer-only matches: the trainer of a session that is not theirs
    expect(await found(w.mB, 'member', 'נועם')).toEqual([]);
    // a member never matches a tour, even by a guest's name
    expect(await found(w.mNone, 'member', 'Maya')).toEqual([]);
  });

  it("a member's all-digit term equal to their own client number finds nothing, and no hit carries a client number or a staff serial", async () => {
    // the staff-only arms never apply to a member: own name, own phone and own gym number find nothing
    for (const term of ['70001', '7000', 'דנה', 'Dana Levi', phoneA, '0' + phoneA.slice(4)]) {
      expect(await found(w.mA, 'member', term), term).toEqual([]);
    }
    const keys = (v: unknown, out: Set<string> = new Set()): Set<string> => {
      if (Array.isArray(v)) v.forEach((x) => keys(x, out));
      else if (v !== null && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          out.add(k);
          keys(x, out);
        }
      }
      return out;
    };
    const bodies: Json[] = [
      (await search(w.mA, 'member', 'נועם')).body,
      (await search(w.manager, 'manager', 'Dana')).body,
      (await search(w.receptionist, 'receptionist', 'Maya')).body,
      (await search(w.manager, 'manager', '70001')).body,
    ];
    for (const body of bodies) {
      expect((body['data'] as Json[]).length).toBeGreaterThan(0);
      const all = [...keys(body)];
      expect(all.filter((k) => /client_number|staff_number|serial/i.test(k))).toEqual([]);
      expect(JSON.stringify(body)).not.toMatch(/\b(70001|70002|80001|80002)\b/);
    }
  });

  it('the term is required: missing, one character, or marks only answer 400 with field search; a cursor of another shape answers INVALID_CURSOR', async () => {
    for (const term of [null, '', 'a', ' a ', '‎‏', ' ‎ ', 'x'.repeat(101)]) {
      const r = await search(w.manager, 'manager', term);
      expect([term, r.status], String(term)).toEqual([term, 400]);
      expect(r.body['code']).toBe('INVALID_REQUEST');
      expect(r.body['field_errors']).toEqual([{ field: 'search', message: expect.any(String) }]);
    }
    expect((await search(w.manager, 'manager', 'x'.repeat(100))).status).toBe(200);
    expect((await search(w.manager, 'manager', 'ab')).status).toBe(200);
    const cursor = (parts: unknown): string => Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url');
    const asOf = NOW;
    const good = ['2027-01-04T06:00:00Z', randomUUID()];
    for (const bad of [
      cursor(['2027-01-04T06:00:00Z', randomUUID(), asOf]), // a listAppointments cursor
      cursor(['x', good[0], good[1], asOf]),
      cursor(['u', 'not a time', good[1], asOf]),
      cursor(['u', good[0], 'not a uuid', asOf]),
      cursor(['u', good[0], good[1], 'yesterday']),
      cursor(['u', good[0], good[1], asOf, 'extra']),
      cursor(['u', '', '', asOf]), // an empty position belongs to the past part only
      'not-a-cursor',
    ]) {
      const r = await search(w.manager, 'manager', 'Maya', `cursor=${enc(bad)}`);
      expect([bad, r.status, r.body['code']], bad).toEqual([bad, 400, 'INVALID_CURSOR']);
    }
    expect((await search(w.manager, 'manager', 'Maya', 'limit=0')).body['field_errors']).toEqual([{ field: 'limit', message: expect.any(String) }]);
    expect((await search(w.manager, 'manager', 'Maya', 'bogus=1')).status).toBe(400);
  });

  it("every page keeps the first page's as_of", async () => {
    const first = await search(w.manager, 'manager', 'Test type', 'limit=2');
    expect(first.body['page']['as_of']).toBe(NOW);
    const want = await order([a('past'), a('aOther'), a('aMine'), a('bOne'), a('cOne'), ids['u1']!, ids['p1']!, ids['p2']!, ids['p3']!]);
    const got = (first.body['data'] as Json[]).map(hitId);
    let cursor: string | null = first.body['page']['next_cursor'];
    try {
      // the clock runs a week on: every upcoming appointment has now ended, but the listing still judges at the first as_of
      clock = '2027-01-12T06:00:00Z';
      while (cursor !== null) {
        const p: Res = await search(w.manager, 'manager', 'Test type', `limit=2&cursor=${enc(cursor)}`);
        expect(p.status, JSON.stringify(p.body)).toBe(200);
        expect(p.body['page']['as_of']).toBe(NOW);
        got.push(...(p.body['data'] as Json[]).map(hitId));
        for (const h of p.body['data'] as Json[]) expect(h['upcoming']).toBe(want.indexOf(hitId(h)) < 5);
        cursor = p.body['page']['next_cursor'];
      }
    } finally {
      clock = NOW;
    }
    expect(got).toEqual(want);
  });
});
