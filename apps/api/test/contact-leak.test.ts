import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedMember, seedMemberActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';

// D506 (and D467): a client never gets another person's email, home address or birth date, from any read a client may
// make. The raw HTTP JSON is walked key by key (responses go out without schema validation), and the raw text is searched
// for the values seeded on the other people. A plain member and an account that is both member and manager (acting as a
// member) are checked; a manager's staff list is the control that the scan looks for real strings.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let plain: MemberPerson;
let dual: MemberPerson;
let dualPartner: MemberPerson;
let otherBranch: Branch;
/** The live couple of each member, so the partner reads have content. */
const coupleOf = new Map<string, string>();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json; raw: string };

const SECRET_KEYS = new Set([
  'email',
  'birth_date',
  'home_address',
  'home_country',
  'home_city_code',
  'home_street',
  'home_house_number',
  'street',
  'house_number',
]);

/** Every path at which a secret key appears anywhere in the JSON (as number-leak.test.ts). */
function leaks(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaks(v, `${path}[${i}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => (SECRET_KEYS.has(k) ? [`${path}.${k}`] : []).concat(leaks(v, `${path}.${k}`)));
  }
  return [];
}

const STREET = 'רחוב בן יהודה';
const HOUSE = '77ב';
const OWN_EMAIL = 'own.d506@example.invalid';
const OWN_BIRTH = '1991-01-11';
const OTHERS_VALUES: string[] = [STREET, HOUSE];

async function get(actor: Actor, role: string, path: string): Promise<Res> {
  const res = await app.request(`/api/v1/${path}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  const raw = await res.text();
  let body: Json = {};
  try {
    body = JSON.parse(raw) as Json;
  } catch {
    // not JSON: the raw text is still searched
  }
  return { status: res.status, body, raw };
}

/** The staff of the world get an email, a birth date and a home address, all synthetic and distinct. */
async function seedStaffContacts(): Promise<void> {
  const people: [string, Person][] = [
    ['trainerA', w.trainerA],
    ['trainerB', w.trainerB],
    ['consultant', w.consultant],
    ['receptionist', w.receptionist],
    ['manager', w.manager],
  ];
  let n = 0;
  for (const [name, p] of people) {
    n += 1;
    const email = `${name}.d506@example.invalid`;
    const birth = `1970-0${n}-1${n}`;
    await owner`update app.staff_members set email = ${email}, birth_date = ${birth}::date,
      home_country = 'IL', home_city_code = 3000, home_street = ${STREET}, home_house_number = ${HOUSE}
      where id = ${p.staffId}`;
    OTHERS_VALUES.push(email, birth);
  }
}

async function seedCustomerContact(m: MemberPerson, email: string, birth: string): Promise<void> {
  await owner`update app.customers set email = ${email}, birth_date = ${birth}::date
    where id = (select customer_id from app.member_records where id = ${m.memberId})`;
}

beforeAll(async () => {
  w = await seedBookingWorld();
  plain = w.mA;
  dual = w.mB;
  // the dual account is also a manager, in another organization (D473: a phone is a client's or a staff member's of one
  // organization, never both), on the same verified phone, as number-leak.test.ts
  otherBranch = await seedBranch();
  await seedMember(otherBranch);
  const [acct] = await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${dual.accountId}`;
  await owner.begin(async (tx) => {
    const staffId = randomUUID();
    await tx`insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
             values (${staffId}, ${otherBranch.orgId}, ${dual.accountId}, 'dual manager', 'active', ${acct?.['phone'] as string})`;
    await tx`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
             values (${otherBranch.orgId}, ${otherBranch.branchId}, ${staffId}, 'manager', true, true)`;
  });
  await seedStaffContacts();
  // the partners and the readers
  dualPartner = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, dualPartner.memberId, w.trainerB.staffId);
  await seedCustomerContact(w.mOther, 'partner.d506@example.invalid', '1969-02-02');
  await seedCustomerContact(dualPartner, 'partner2.d506@example.invalid', '1968-03-03');
  OTHERS_VALUES.push('partner.d506@example.invalid', '1969-02-02', 'partner2.d506@example.invalid', '1968-03-03');
  await seedCustomerContact(plain, OWN_EMAIL, OWN_BIRTH);
  for (const [a, b] of [
    [plain, w.mOther],
    [dual, dualPartner],
  ] as const) {
    const { coupleId } = await linkDirect(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, a, b);
    coupleOf.set(a.memberId, coupleId);
  }
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

describe('the walker', () => {
  it('finds the keys in nested objects and arrays', () => {
    expect(leaks({ a: [{ b: { email: 'x' } }], home_address: null })).toEqual(['$.a[0].b.email', '$.home_address']);
    expect(leaks({ a: 'email' })).toEqual([]);
  });
});

describe('a member asking for the staff list', () => {
  it('is refused, and nothing of the answers carries another person’s value', async () => {
    const b = w.b.branchId;
    const refused: [string, Res][] = [
      ['staff list', await get(plain, 'member', `branches/${b}/staff`)],
      ['future appointments', await get(plain, 'member', `branches/${b}/staff/${w.trainerA.staffId}/future-appointments`)],
      ['staff list, member sending a manager role', await get(plain, 'manager', `branches/${b}/staff`)],
      ['staff list, dual account as member', await get(dual, 'member', `branches/${b}/staff`)],
    ];
    expect(refused[0]![1].status, refused[0]![1].raw).toBe(403);
    expect(refused[0]![1].body['code']).toBe('FORBIDDEN');
    expect(refused[1]![1].status, refused[1]![1].raw).toBe(403);
    expect(refused[1]![1].body['code']).toBe('FORBIDDEN');
    expect(refused[2]![1].status, refused[2]![1].raw).toBe(403);
    expect(refused[2]![1].body['code']).toBe('STAFF_GRANT_REQUIRED');
    expect(refused[3]![1].status, refused[3]![1].raw).toBe(403);
    expect(refused[3]![1].body['code']).toBe('FORBIDDEN');
    for (const [name, res] of refused) {
      expect(leaks(res.body), name).toEqual([]);
      for (const v of OTHERS_VALUES) expect(res.raw, `${name} ${v}`).not.toContain(v);
    }
  });
});

describe('member reads about other people carry no contact key and no other person’s value', () => {
  /** Every GET route a member may call that answers about other people, with the ids this world gives it. */
  const reads = (m: MemberPerson, appt: string): [string, string][] => {
    const b = `branches/${w.b.branchId}`;
    return [
      ['own appointments', `${b}/appointments`],
      ['the own appointment', `${b}/appointments/${appt}`],
      ['the own appointment contact', `${b}/appointments/${appt}/contact`],
      ['the own appointment prepared reminder', `${b}/appointments/${appt}/prepared-whatsapp-reminder`],
      ['the appointments outside branch hours', `${b}/appointments/outside-branch-hours`],
      ['another member’s appointment', `${b}/appointments/${w.appts.aOther}`],
      ['the consultant meeting of another member', `${b}/appointments/${w.appts.cOne}`],
      ['team', `${b}/team`],
      ['a trainer card', `${b}/staff/${w.trainerA.staffId}/card`],
      ['a trainer card (other trainer)', `${b}/staff/${w.trainerB.staffId}/card`],
      ['a consultant card', `${b}/staff/${w.consultant.staffId}/card`],
      ['a receptionist card', `${b}/staff/${w.receptionist.staffId}/card`],
      ['a manager card', `${b}/staff/${w.manager.staffId}/card`],
      ['providers', `${b}/providers`],
      ['calendar', `${b}/calendar`],
      ['the couple', `${b}/couples/${coupleOf.get(m.memberId)}`],
      ['trainer assignments', `${b}/members/${m.memberId}/trainer-assignments`],
      ['consultant assignments', `${b}/members/${m.memberId}/consultant-assignments`],
      ['purchases', `${b}/members/${m.memberId}/purchases`],
      ['packages', `${b}/members/${m.memberId}/packages`],
      ['credits', `${b}/members/${m.memberId}/credits`],
      ['the partner member detail', `${b}/members/${m === plain ? w.mOther.memberId : dualPartner.memberId}`],
      ['another member detail', `${b}/members/${w.mNone.memberId}`],
      ['the members list', `${b}/members`],
      ['the member photos', `${b}/members/photos?ids=${w.mOther.memberId},${dualPartner.memberId}`],
      ['availability of a trainer', `${b}/availability?provider_staff_id=${w.trainerA.staffId}&appointment_type_id=${w.typeT}&from=2027-01-04T00:00:00Z&to=2027-01-05T00:00:00Z`],
      ['notifications', `${b}/me/notifications`],
      ['branches', 'branches'],
      ['the branch', b],
      ['appointment types', `${b}/appointment-types`],
      ['price list', `${b}/price-list`],
      ['my card', `${b}/me/card`],
      ['tours', `${b}/tours`],
      ['tour givers', `${b}/tour-givers`],
      ['credit requests', `${b}/credit-requests`],
      ['import batches', `${b}/import-batches`],
      ['the monthly report', `${b}/reports/monthly`],
      ['desk verifications', `${b}/desk-verifications`],
      ['availability of provider A', `${b}/providers/${w.profA}/availability-periods?starts_on=2027-01-03&ends_on=2027-01-10`],
      ['availability template of provider A', `${b}/providers/${w.profA}/availability-template`],
      ['trainer settings of provider A', `${b}/providers/${w.profA}/trainer-settings`],
      ['contact preferences of provider A', `${b}/providers/${w.profA}/contact-preferences`],
      ['standing series of provider A', `${b}/providers/${w.profA}/standing-series`],
      ['my devices', 'me/devices'],
      ['my colours', 'me/colours'],
      ['localities', 'localities'],
      ['observances', 'observances?from=2027-01-01&to=2027-01-31'],
      ['public branches', 'public/branches'],
      ['a public branch', `public/branches/${w.b.branchId}`],
    ];
  };
  const MUST_ANSWER = ['own appointments', 'the own appointment', 'team', 'a trainer card', 'a consultant card', 'the couple', 'trainer assignments'];

  for (const [label, who] of [
    ['a member', 'plain'],
    ['a member + manager account acting as member', 'dual'],
  ] as const) {
    it(`for ${label}`, async () => {
      const m = who === 'plain' ? plain : dual;
      const appt = who === 'plain' ? w.appts.aMine : w.appts.bOne;
      const checked: string[] = [];
      for (const [name, path] of reads(m, appt)) {
        const res = await get(m, 'member', path);
        // a read the member is refused or has no row for is fine; it must still carry nothing
        expect(leaks(res.body), `${name} (${res.status}): ${res.raw.slice(0, 300)}`).toEqual([]);
        for (const v of OTHERS_VALUES) expect(res.raw, `${name} (${res.status}) holds ${v}`).not.toContain(v);
        if (res.status === 200) checked.push(name);
      }
      // the scan is only meaningful when the main reads really answered
      for (const name of MUST_ANSWER) expect(checked, `${name} answered 200`).toContain(name);
    });
  }
});

describe('the member’s own reads', () => {
  it('carry their own values and no other person’s', async () => {
    const me = await get(plain, 'member', 'me');
    expect(me.status, me.raw).toBe(200);
    const detail = await get(plain, 'member', `branches/${w.b.branchId}/members/${plain.memberId}`);
    expect(detail.status, detail.raw).toBe(200);
    for (const res of [me, detail]) {
      expect(res.raw).toContain(OWN_EMAIL);
      for (const v of OTHERS_VALUES) expect(res.raw, v).not.toContain(v);
    }
    expect(detail.body['data']['birth_date']).toBe(OWN_BIRTH);
  });

  it('for a member + manager account acting as member: no other person’s value', async () => {
    const me = await get(dual, 'member', 'me');
    const detail = await get(dual, 'member', `branches/${w.b.branchId}/members/${dual.memberId}`);
    expect(me.status, me.raw).toBe(200);
    expect(detail.status, detail.raw).toBe(200);
    for (const res of [me, detail]) for (const v of OTHERS_VALUES) expect(res.raw, v).not.toContain(v);
  });
});

describe('control', () => {
  it('the manager’s staff list carries the seeded values', async () => {
    const res = await get(w.manager, 'manager', `branches/${w.b.branchId}/staff`);
    expect(res.status, res.raw).toBe(200);
    const row = res.body['data']['staff'].find((r: Json) => r['staff_id'] === w.trainerA.staffId);
    expect(row).toMatchObject({ email: 'trainerA.d506@example.invalid', birth_date: '1970-01-11' });
    expect(row['home_address']['street']).toBe(STREET);
    expect(res.raw).toContain(HOUSE);
    expect(leaks(res.body).length).toBeGreaterThan(0);
  });
});
