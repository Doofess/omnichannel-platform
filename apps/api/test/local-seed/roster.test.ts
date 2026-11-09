import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { LANDMARK } from '../../../../packages/branch-setup/src/spec.js';
import { seedId } from '../../src/local-seed/ids.js';
import { LOCAL_PHONES, buildRoster } from '../../src/local-seed/roster.js';

const today = Temporal.PlainDate.from('2026-11-09');
const roster = () => buildRoster({ today, phones: LOCAL_PHONES });
const D294 = new Set(['6:1', '12:2', '12:3', '24:2', '24:3', '48:1', '48:2', '48:3']);

describe('local seed roster', () => {
  it('seedId is a stable v4-shaped uuid', () => {
    expect(seedId('a')).toBe(seedId('a'));
    expect(seedId('a')).not.toBe(seedId('b'));
    expect(seedId('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('counts', () => {
    const r = roster();
    expect(r.members).toHaveLength(120);
    const by = (role: string) => r.staff.filter((s) => s.role === role).length;
    expect([by('trainer'), by('consultant'), by('receptionist'), by('vice_manager'), by('fitness_manager')]).toEqual([8, 3, 2, 1, 1]);
  });

  it('deterministic', () => {
    expect(roster()).toEqual(roster());
  });

  it('unique', () => {
    const r = roster();
    const keys = [...r.staff.map((s) => s.key), ...r.members.map((m) => m.key)];
    const phones = [...r.staff.map((s) => s.phone), ...r.members.map((m) => m.phone)];
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(phones).size).toBe(phones.length);
    const nums = r.members.map((m) => m.clientNumber);
    expect(new Set(nums).size).toBe(nums.length);
    expect(nums[0]).toBe('20001');
  });

  it('sign-ins', () => {
    const r = roster();
    const s = LOCAL_PHONES.signIn;
    const staffByPhone = (p: string) => r.staff.filter((x) => x.phone === p);
    for (const [p, role] of [
      [s.trainer, 'trainer'],
      [s.consultant, 'consultant'],
      [s.receptionist, 'receptionist'],
      [s.viceManager, 'vice_manager'],
      [s.fitnessManager, 'fitness_manager'],
    ] as const) {
      expect(staffByPhone(p)).toHaveLength(1);
      expect(staffByPhone(p)[0]).toMatchObject({ role, signIn: true });
    }
    expect(r.staff.filter((x) => x.signIn)).toHaveLength(5);
    const trainer = staffByPhone(s.trainer)[0]!;
    expect(r.members[0]).toMatchObject({ phone: s.member, active: true, signIn: true, trainerKey: trainer.key });
    expect(r.members[1]).toMatchObject({ phone: s.inactiveMember, active: false, signIn: true });
    expect(r.members.filter((m) => m.signIn)).toHaveLength(2);
  });

  it('names', () => {
    const r = roster();
    const people = [...r.staff, ...r.members];
    const he = people.filter((p) => /[֐-׿]/.test(p.displayName)).length;
    const latin = people.filter((p) => /^[A-Za-z]/.test(p.displayName)).length;
    expect(he / people.length).toBeGreaterThanOrEqual(0.75);
    expect(latin).toBeGreaterThanOrEqual(10);
    expect(new Set(people.map((p) => p.formOfAddress))).toEqual(new Set(['masculine', 'feminine', 'prefer_not_to_say', null]));
  });

  it('templates inside hours', () => {
    for (const s of roster().staff) {
      for (const w of s.template) {
        const ok = LANDMARK.hours.some((h) => h.weekday === w.dayOffset && h.start <= w.start && w.end <= h.end);
        expect(ok, `${s.key} ${w.dayOffset} ${w.start}-${w.end}`).toBe(true);
      }
      if (s.role !== 'trainer' && s.role !== 'consultant') expect(s.template).toEqual([]);
    }
  });

  it('packages', () => {
    const r = roster();
    const personal = r.members.flatMap((m) => m.packages.filter((p) => p.kind === 'personal'));
    expect(personal).toHaveLength(120);
    for (const p of personal) expect(D294.has(`${p.size}:${p.level}`)).toBe(true);
    const expired = personal.filter((p) => p.expiresOn && Temporal.PlainDate.compare(p.expiresOn, today) < 0);
    expect(expired.length).toBeGreaterThanOrEqual(3);
    expect(personal.filter((p) => p.expiresOn === null).length).toBeGreaterThanOrEqual(1);
    for (const m of r.members) {
      const c = m.packages.filter((p) => p.kind === 'counselling');
      expect(c).toHaveLength(m.consultantKey ? 1 : 0);
    }
  });
});
