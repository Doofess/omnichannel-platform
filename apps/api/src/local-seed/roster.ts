import { ROLE } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';

export type FormOfAddress = 'masculine' | 'feminine' | 'prefer_not_to_say' | null;
export type SeedRole =
  | typeof ROLE.trainer
  | typeof ROLE.consultant
  | typeof ROLE.receptionist
  | typeof ROLE.vice_manager
  | typeof ROLE.fitness_manager;
export type TemplateWindow = { dayOffset: 0 | 1 | 2 | 3 | 4 | 5 | 6; start: string; end: string };
export type SeedStaff = {
  key: string;
  displayName: string;
  formOfAddress: FormOfAddress;
  phone: string;
  role: SeedRole;
  signIn: boolean;
  template: TemplateWindow[];
};
export type SeedPackage = {
  key: string;
  kind: 'personal' | 'counselling';
  size: number;
  level: 1 | 2 | 3 | null;
  purchasedOn: Temporal.PlainDate;
  expiresOn: Temporal.PlainDate | null;
};
export type SeedMember = {
  key: string;
  displayName: string;
  formOfAddress: FormOfAddress;
  phone: string;
  clientNumber: string;
  active: boolean;
  trainerKey: string;
  consultantKey: string | null;
  packages: SeedPackage[];
  signIn: boolean;
};
export type SignInPhones = Record<
  typeof ROLE.trainer | typeof ROLE.consultant | typeof ROLE.receptionist | typeof ROLE.member | 'viceManager' | 'fitnessManager' | 'inactiveMember',
  string
>;
export type RosterPhones = { signIn: SignInPhones; staff: (i: number) => string; member: (i: number) => string };
export type Roster = { staff: SeedStaff[]; members: SeedMember[] };

export const LOCAL_PHONES: RosterPhones = {
  signIn: {
    trainer: '+972509700002',
    consultant: '+972509700003',
    receptionist: '+972509700004',
    member: '+972509700005',
    viceManager: '+972509700006',
    fitnessManager: '+972509700007',
    inactiveMember: '+972509700008',
  },
  staff: (i) => `+9725097000${String(10 + i).padStart(2, '0')}`,
  member: (i) => `+97250971${String(i).padStart(4, '0')}`,
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Gender = 'masculine' | 'feminine';
type FirstName = { name: string; gender: Gender };
const HE_FIRST: FirstName[] = [
  { name: 'יוסי', gender: 'masculine' },
  { name: 'מיכל', gender: 'feminine' },
  { name: 'נועה', gender: 'feminine' },
  { name: 'דני', gender: 'masculine' },
  { name: 'אורית', gender: 'feminine' },
  { name: 'עמית', gender: 'masculine' },
  { name: 'שירה', gender: 'feminine' },
  { name: 'אבי', gender: 'masculine' },
  { name: 'רונית', gender: 'feminine' },
  { name: 'איתי', gender: 'masculine' },
  { name: 'תמר', gender: 'feminine' },
  { name: 'גיא', gender: 'masculine' },
  { name: 'הילה', gender: 'feminine' },
  { name: 'אלון', gender: 'masculine' },
  { name: 'ליאור', gender: 'masculine' },
  { name: 'מאיה', gender: 'feminine' },
  { name: 'רועי', gender: 'masculine' },
  { name: 'ענת', gender: 'feminine' },
  { name: 'ערן', gender: 'masculine' },
  { name: 'יעל', gender: 'feminine' },
];
const HE_LAST = ['כהן', 'לוי', 'פרץ', 'מזרחי', 'ביטון', 'אברהם', 'דהן', 'פרידמן', 'שפירא', 'אזולאי', 'חדד', 'גולן', 'בר', 'אדרי', 'רוזן'];
const EN_FIRST: FirstName[] = [
  { name: 'Daniel', gender: 'masculine' },
  { name: 'Emma', gender: 'feminine' },
  { name: 'Michael', gender: 'masculine' },
  { name: 'Sarah', gender: 'feminine' },
  { name: 'David', gender: 'masculine' },
  { name: 'Rachel', gender: 'feminine' },
];
const EN_LAST = ['Green', 'Cohen', 'Miller', 'Stone', 'Brooks', 'Katz'];

function personName(rng: () => number): { displayName: string; gender: Gender } {
  const hebrew = rng() < 0.85;
  const pick = <T>(list: T[]): T => list[Math.floor(rng() * list.length)]!;
  const first = hebrew ? pick(HE_FIRST) : pick(EN_FIRST);
  const last = hebrew ? pick(HE_LAST) : pick(EN_LAST);
  return { displayName: `${first.name} ${last}`, gender: first.gender };
}

function addressFor(index: number, gender: Gender): FormOfAddress {
  if (index % 40 === 3) return null;
  if (index % 17 === 5) return 'prefer_not_to_say';
  return gender;
}

type Day = TemplateWindow['dayOffset'];
const windows = (days: Day[], start: string, end: string): TemplateWindow[] =>
  days.map((dayOffset) => ({ dayOffset, start, end }));
const SUN_THU: Day[] = [0, 1, 2, 3, 4];

function trainerTemplate(i: number): TemplateWindow[] {
  const shape = i % 3;
  const result =
    shape === 0
      ? windows(SUN_THU, '06:00', '14:00')
      : shape === 1
        ? windows(SUN_THU, '14:00', '22:00')
        : [...windows(SUN_THU, '07:00', '11:00'), ...windows(SUN_THU, '16:00', '21:00')];
  if (i === 1 || i === 4 || i === 6) result.push(...windows([5], '08:00', '13:00'));
  if (i === 5) result.push(...windows([6], '09:00', '12:00'));
  return result;
}

// D294 personal price list (size 1 exists in the list but the roster never uses it).
const PERSONAL_PAIRS: { size: number; level: 1 | 2 | 3 }[] = [
  { size: 6, level: 1 },
  { size: 12, level: 2 },
  { size: 12, level: 3 },
  { size: 24, level: 2 },
  { size: 24, level: 3 },
  { size: 48, level: 1 },
  { size: 48, level: 2 },
  { size: 48, level: 3 },
];
const SIGN_IN_PAIR = PERSONAL_PAIRS.find((p) => p.size === 48 && p.level === 2)!;

export function buildRoster(opts: { today: Temporal.PlainDate; phones: RosterPhones; memberCount?: number }): Roster {
  const { today, phones } = opts;
  const memberCount = opts.memberCount ?? 120;
  const rng = mulberry32(0x6f6d6e69);
  const staff: SeedStaff[] = [];
  let staffPhoneIndex = 0;
  let personIndex = 0;

  const addStaff = (role: SeedRole, count: number, signInPhone: string, template: (i: number) => TemplateWindow[]) => {
    for (let i = 0; i < count; i++) {
      const n = personName(rng);
      staff.push({
        key: `staff:${role}:${i}`,
        displayName: n.displayName,
        formOfAddress: addressFor(personIndex, n.gender),
        phone: i === 0 ? signInPhone : phones.staff(staffPhoneIndex++),
        role,
        signIn: i === 0,
        template: template(i),
      });
      personIndex++;
    }
  };
  addStaff(ROLE.trainer, 8, phones.signIn.trainer, trainerTemplate);
  addStaff(ROLE.consultant, 3, phones.signIn.consultant, (i) =>
    i === 2 ? windows(SUN_THU, '12:00', '20:00') : windows(SUN_THU, '09:00', '17:00'),
  );
  addStaff(ROLE.receptionist, 2, phones.signIn.receptionist, () => []);
  addStaff(ROLE.vice_manager, 1, phones.signIn.viceManager, () => []);
  addStaff(ROLE.fitness_manager, 1, phones.signIn.fitnessManager, () => []);

  const trainers = staff.filter((s) => s.role === ROLE.trainer);
  const consultants = staff.filter((s) => s.role === ROLE.consultant);
  const members: SeedMember[] = [];
  let consultantCounter = 0;

  for (let i = 0; i < memberCount; i++) {
    const n = personName(rng);
    const roll = rng();
    const active = i === 1 ? false : i === 0 ? true : roll >= 0.04;
    const consultant = rng() < 0.4 ? consultants[consultantCounter++ % consultants.length]! : null;
    // The draws happen for every member, so the sign-in member's fixed package leaves everyone else's as it was.
    const drawn = PERSONAL_PAIRS[Math.floor(rng() * PERSONAL_PAIRS.length)]!;
    const purchasedOn = today.subtract({ days: 15 + Math.floor(rng() * 76) });
    const expiryRoll = rng();
    // The sign-in member pays for every seeded session with one large package that outlasts the seeded weeks, so an
    // upcoming session is always booked for them (the seed books in date order and skips a session without credit).
    const pair = i === 0 ? SIGN_IN_PAIR : drawn;
    const expiresOn =
      i === 0
        ? purchasedOn.add({ days: 180 })
        : expiryRoll < 0.1
          ? today.subtract({ days: 3 })
          : expiryRoll < 0.6
            ? purchasedOn.add({ days: 180 })
            : null;
    const key = `member:${i}`;
    const packages: SeedPackage[] = [
      { key: `${key}:personal`, kind: 'personal', size: pair.size, level: pair.level, purchasedOn, expiresOn },
    ];
    const counsellingSize = rng() < 0.5 ? 1 : 2;
    const counsellingAge = 15 + Math.floor(rng() * 76);
    if (consultant) {
      packages.push({
        key: `${key}:counselling`,
        kind: 'counselling',
        size: counsellingSize,
        level: null,
        purchasedOn: today.subtract({ days: counsellingAge }),
        expiresOn: null,
      });
    }
    members.push({
      key,
      displayName: n.displayName,
      formOfAddress: addressFor(personIndex, n.gender),
      phone: i === 0 ? phones.signIn.member : i === 1 ? phones.signIn.inactiveMember : phones.member(i),
      clientNumber: String(20001 + i),
      active,
      trainerKey: trainers[i % trainers.length]!.key,
      consultantKey: consultant?.key ?? null,
      packages,
      signIn: i < 2,
    });
    personIndex++;
  }
  return { staff, members };
}
