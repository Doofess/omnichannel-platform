import { describe, expect, it } from 'vitest';
import { Appointment, MyColoursResponseSchema, ObservanceSchema, ObservancesResponseSchema, SetColourBodySchema } from '../src/index.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('colour contracts', () => {
  it('SetColourBody accepts a key or null and rejects other colours', () => {
    expect(SetColourBodySchema.safeParse({ colour_key: 'teal' }).success).toBe(true);
    expect(SetColourBodySchema.safeParse({ colour_key: null }).success).toBe(true);
    expect(SetColourBodySchema.safeParse({ colour_key: 'red' }).success).toBe(false);
    expect(SetColourBodySchema.safeParse({ colour_key: 'teal', extra: 1 }).success).toBe(false);
  });

  it('MyColoursResponse carries the resolved colour per type', () => {
    const row = { appointment_type_id: ID, kind: 'trainer_session', name_he: 'אימון', name_en: null, colour: { key: 'blue', source: 'default' } };
    expect(MyColoursResponseSchema.safeParse({ types: [row] }).success).toBe(true);
    expect(MyColoursResponseSchema.safeParse({ types: [{ ...row, colour: { key: 'red', source: 'default' } }] }).success).toBe(false);
  });

  it('the appointment schema requires colour', () => {
    const base = {
      id: ID, branch_id: ID, member: { id: ID }, couple_id: null, partner_member_id: null, partner_display_name: null,
      provider: { staff_id: ID, kind: 'trainer' }, type: { id: ID, name_he: 'א', name_en: null, color: '#fff' },
      starts_at: '2026-11-01T10:00:00Z', ends_at: '2026-11-01T11:00:00Z', duration_minutes: 60, status: 'confirmed',
      version: 1, history: false, unfunded_legacy: false, allowed_actions: [],
    };
    expect(Appointment.safeParse(base).success).toBe(false);
    expect(Appointment.safeParse({ ...base, colour: { key: 'blue', source: 'default' } }).success).toBe(true);
  });

  it('observances parse', () => {
    const o = { key: 'purim', starts_on: '2027-03-23', ends_on: '2027-03-23', shift: 'none', show_hebrew_date: false };
    expect(ObservanceSchema.safeParse(o).success).toBe(true);
    expect(ObservancesResponseSchema.safeParse({ observances: [o] }).success).toBe(true);
    expect(ObservanceSchema.safeParse({ ...o, shift: 'sideways' }).success).toBe(false);
    expect(ObservanceSchema.safeParse({ ...o, starts_on: '27-03-23' }).success).toBe(false);
  });
});
