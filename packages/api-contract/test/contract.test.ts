import { describe, expect, it } from 'vitest';
import {
  AdmissionCheckBody,
  AdmissionResult,
  Appointment,
  BookBody,
  BranchInfo,
  BranchInfoBody,
  CancelBody,
  CREDIT_ENTRY_KINDS,
  ChangeSeriesBody,
  CreateSeriesBody,
  DurationBody,
  DeskDecision,
  DeskRequestBody,
  DeskRequestList,
  DeskRequestOpened,
  DeskApproveBody,
  InboxQuery,
  Me,
  Notification,
  Ok,
  OkList,
  PhoneChallengeBody,
  PhoneVerifyBody,
  PreferencesBody,
  Problem,
  StaffCard,
  SignInCodeBody,
  SignInCodeIssued,
  SignoutBody,
  SeriesList,
  SeriesWriteResult,
  SignupProfileBody,
  StandingSeries,
  StandingSlotBody,
  StopSeriesBody,
} from '../src/index.js';

const ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

describe('request schemas are strict', () => {
  it('PhoneChallengeBody takes an E.164 number and nothing else', () => {
    expect(PhoneChallengeBody.safeParse({ phone_e164: '+972500009999' }).success).toBe(true);
    expect(PhoneChallengeBody.safeParse({ phone_e164: '0500009999' }).success).toBe(false);
    expect(PhoneChallengeBody.safeParse({ phone_e164: '+972500009999', extra: 1 }).success).toBe(false);
  });

  it('SignInCodeBody accepts android and windows and refuses another client', () => {
    const base = { phone_e164: '+972500009999', install_id: ID, locale: 'he' };
    expect(SignInCodeBody.safeParse({ ...base, client: 'android' }).success).toBe(true);
    expect(SignInCodeBody.safeParse({ ...base, client: 'windows' }).success).toBe(true);
    expect(SignInCodeBody.safeParse({ ...base, client: 'ios' }).success).toBe(false);
    expect(SignInCodeBody.safeParse({ ...base }).success).toBe(false);
    expect(SignInCodeBody.safeParse({ ...base, client: 'android', extra: 1 }).success).toBe(false);
    expect(SignInCodeBody.safeParse({ ...base, locale: 'fr', client: 'android' }).success).toBe(false);
    expect(SignInCodeBody.safeParse({ ...base, phone_e164: '0500009999', client: 'android' }).success).toBe(false);
  });

  it('SignInCodeIssued tolerates an additive field', () => {
    expect(
      SignInCodeIssued.safeParse({ challenge_id: ID, expires_at: 'a', resend_after: 'b', later: 1 }).success,
    ).toBe(true);
  });

  it('PhoneVerifyBody takes exactly six digits', () => {
    expect(PhoneVerifyBody.safeParse({ code: '123456' }).success).toBe(true);
    for (const code of ['12345', '12345a', '1234567', '12 456', 123456]) {
      expect(PhoneVerifyBody.safeParse({ code }).success, String(code)).toBe(false);
    }
  });

  it('a refused code never appears in the issues', () => {
    const r = PhoneVerifyBody.safeParse({ code: '98765x' });
    expect(JSON.stringify(r.error?.issues)).not.toContain('98765x');
  });

  it('AdmissionCheckBody names a branch id', () => {
    expect(AdmissionCheckBody.safeParse({ branch_id: ID }).success).toBe(true);
    expect(AdmissionCheckBody.safeParse({ branch_id: 'nope' }).success).toBe(false);
    expect(AdmissionCheckBody.safeParse({ branch_id: ID, organization_id: ID }).success).toBe(false);
  });

  it('PreferencesBody needs a language or a form of address', () => {
    expect(PreferencesBody.safeParse({ expected_version: 1 }).success).toBe(false);
    expect(PreferencesBody.safeParse({ language: 'en', expected_version: 1 }).success).toBe(true);
    expect(SignupProfileBody.safeParse({ form_of_address: 'feminine', expected_version: 2 }).success).toBe(true);
    expect(SignupProfileBody.safeParse({ form_of_address: 'other', expected_version: 2 }).success).toBe(false);
    expect(SignoutBody.safeParse({}).success).toBe(true);
    expect(SignoutBody.safeParse({ installation_id: 'nope' }).success).toBe(false);
  });

  it('InboxQuery refuses an unknown parameter and a bad flag', () => {
    expect(InboxQuery.safeParse({ unread_only: 'true', limit: '20' }).success).toBe(true);
    expect(InboxQuery.safeParse({ unread_only: 'yes' }).success).toBe(false);
    expect(InboxQuery.safeParse({ limit: '2x' }).success).toBe(false);
    expect(InboxQuery.safeParse({ bogus: '1' }).success).toBe(false);
  });
});

describe('response schemas tolerate additive server changes', () => {
  const me = {
    account_id: ID,
    account_version: 3,
    language: 'he',
    profile_completion_required: false,
    phone_verification_required: false,
    verified_phone_e164: null,
    branches: [{ branch_id: ID, staff_roles: [] }],
    capabilities: [],
    passkey_enrollment_available: false,
  };

  it('Me carries the verified phone as a string or null; a server without the field (rollback) parses as null', () => {
    expect(Me.parse({ ...me, verified_phone_e164: '+972500001234' }).verified_phone_e164).toBe('+972500001234');
    expect(Me.parse(me).verified_phone_e164).toBeNull();
    const { verified_phone_e164: _omitted, ...without } = me;
    expect(Me.parse(without).verified_phone_e164).toBeNull();
  });

  it('Me carries the open desk request or null; a server without the field parses as null', () => {
    expect(Me.parse(me).desk_verification).toBeNull();
    const open = { branch_id: ID, phone_e164: '+972500001234', requested_at: '2027-01-03T03:00:00Z', reference: 'A1B2C3' };
    // a server that predates `state` sends an open request without it
    expect(Me.parse({ ...me, desk_verification: open }).desk_verification).toEqual({ state: 'open', ...open });
    expect(Me.parse({ ...me, desk_verification: { state: 'open', ...open } }).desk_verification).toEqual({
      state: 'open',
      ...open,
    });
    const declined = { state: 'declined', decided_at: '2027-01-03T04:00:00Z' };
    expect(Me.parse({ ...me, desk_verification: declined }).desk_verification).toEqual(declined);
    const expired = { state: 'expired', requested_at: '2027-01-02T03:00:00Z' };
    expect(Me.parse({ ...me, desk_verification: expired }).desk_verification).toEqual(expired);
    expect(Me.parse({ ...me, desk_verification: null }).desk_verification).toBeNull();
  });

  it('desk verification bodies are strict and its responses parse', () => {
    expect(DeskRequestBody.safeParse({ branch_id: ID, phone_e164: '+972500009999' }).success).toBe(true);
    expect(DeskRequestBody.safeParse({ branch_id: ID, phone_e164: '0500009999' }).success).toBe(false);
    expect(DeskRequestBody.safeParse({ branch_id: ID, phone_e164: '+972500009999', extra: 1 }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: null, staff_id: ID }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: ID }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: null, staff_id: null }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: 'nope', staff_id: null }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null, extra: 1 }).success).toBe(false);
    expect(DeskRequestOpened.parse({ state: 'open', requested_at: '2027-01-03T03:00:00Z', reference: 'A1B2C3' }).state).toBe('open');
    expect(DeskDecision.parse({ state: 'approved', member_id: ID }).member_id).toBe(ID);
    expect(DeskDecision.parse({ state: 'declined' }).state).toBe('declined');
    const item = { id: ID, phone_e164: '+972500009999', requested_at: '2027-01-03T03:00:00Z', reference: 'A1B2C3', member: null, staff: null, version: 1 };
    expect(
      DeskRequestList.parse({ items: [item, { ...item, member: { id: ID, display_name: 'A' }, staff: { id: ID, display_name: 'B' } }] }).items,
    ).toHaveLength(2);
  });

  it('Me parses a branch with no admission', () => {
    const parsed = Me.parse(me);
    expect(parsed.branches[0]?.admission).toBeUndefined();
  });

  it('Me ignores an unknown key and keeps an unknown role or capability', () => {
    const parsed = Me.parse({
      ...me,
      new_flag: true,
      capabilities: ['inbox', 'future_thing'],
      branches: [{ branch_id: ID, staff_roles: ['trainer', 'night_owl'], extra: 1 }],
    });
    expect(parsed.branches[0]?.staff_roles).toEqual(['trainer', 'night_owl']);
    expect(parsed.capabilities).toEqual(['inbox', 'future_thing']);
    expect(parsed).not.toHaveProperty('new_flag');
  });

  it('open enums: a new admission state and notification kind still parse', () => {
    expect(AdmissionResult.parse({ state: 'waitlisted', branch_whatsapp_url: null }).state).toBe('waitlisted');
    const row = {
      id: ID,
      kind: 'class',
      title: 't',
      body: 'b',
      target: { kind: 'appointment', id: ID },
      created_at: '2027-01-03T03:00:00Z',
      read_at: null,
    };
    expect(Notification.parse(row).kind).toBe('class');
  });

  it('Ok and OkList wrap the data', () => {
    expect(Ok(AdmissionResult).parse({ data: { state: 'pending', branch_whatsapp_url: null }, request_id: 'r' }).request_id).toBe('r');
    const list = OkList(Notification).parse({
      data: [],
      page: { next_cursor: null, has_more: false, as_of: '2027-01-03T03:00:00Z', next_since: '2027-01-03T02:58:00Z' },
      request_id: 'r',
    });
    expect(list.page.next_since).toBe('2027-01-03T02:58:00Z');
  });

  it('Problem keeps an unknown extra key', () => {
    const p = Problem.parse({
      type: 'about:blank',
      title: 'SLOT_UNAVAILABLE',
      status: 409,
      code: 'SLOT_UNAVAILABLE',
      detail: 'Request failed.',
      request_id: 'r',
      conflicts: [{ index: 0 }],
    });
    expect(p).toHaveProperty('conflicts');
  });
});

describe('media_complete (plan 17, ruling 2)', () => {
  const media = { media_id: ID, url: 'https://x/y', expires_at: '2026-10-25T00:15:00Z', content_type: 'image/png', byte_size: 5 };
  const card = {
    staff_id: ID,
    display_name: 'Dana',
    roles: ['trainer'],
    bio: null,
    photo: media,
    background: null,
    certificates: [],
    social_links: [],
    phone: null,
    version: 1,
  };

  it('StaffCard without media_complete parses as true', () => {
    const r = StaffCard.safeParse(card);
    expect(r.success && r.data.media_complete).toBe(true);
    const off = StaffCard.safeParse({ ...card, media_complete: false });
    expect(off.success && off.data.media_complete).toBe(false);
  });

  it('BranchInfo without media_complete parses as true', () => {
    const branch = {
      branch_id: ID,
      name_he: 'a',
      name_en: 'a',
      address_he: 'x',
      address_en: 'x',
      location: null,
      map_links: null,
      phones: { reception: null, customer_service: null, whatsapp: null },
      whatsapp_url: null,
      background: null,
      gallery: [],
      hours: { timezone: 'Asia/Jerusalem', days: [] },
      version: 1,
    };
    const r = BranchInfo.safeParse(branch);
    expect(r.success && r.data.media_complete).toBe(true);
  });

  it('BranchInfoBody accepts a body without background_media_id, and still takes null', () => {
    const body = {
      address_he: 'x',
      address_en: 'x',
      reception_phone_e164: null,
      customer_service_phone_e164: null,
      whatsapp_phone_e164: '+972500000009',
      expected_version: 1,
    };
    expect(BranchInfoBody.safeParse(body).success).toBe(true);
    expect(BranchInfoBody.safeParse({ ...body, background_media_id: null }).success).toBe(true);
    expect(BranchInfoBody.safeParse({ ...body, background_media_id: 'nope' }).success).toBe(false);
  });
});

describe('appointment contract (plan 18)', () => {
  const base = {
    id: ID,
    branch_id: ID,
    member: { id: ID },
    couple_id: null,
    partner_member_id: null,
    partner_display_name: null,
    provider: { staff_id: ID, kind: 'trainer' },
    type: { id: ID, name_he: 'אימון', name_en: null, color: '#ffd400' },
    colour: { key: 'blue', source: 'default' },
    starts_at: '2026-11-01T07:00:00Z',
    ends_at: '2026-11-01T08:00:00Z',
    duration_minutes: 60,
    status: 'confirmed',
    version: 1,
    history: false,
    unfunded_legacy: false,
    allowed_actions: ['contact'],
  };
  it('Appointment parses a member projection and a staff projection with credit and created_by', () => {
    expect(Appointment.safeParse(base).success).toBe(true);
    const staff = {
      ...base,
      member: { id: ID, display_name: 'Dana' },
      allowed_actions: ['move', 'cancel'],
      credit: { source: 'package', package_id: ID, package_expired_now: false, returned: false },
      created_by: { actor_id: ID, role: 'manager' },
      outside_branch_hours: false,
    };
    const r = Appointment.safeParse(staff);
    expect(r.success).toBe(true);
    expect(r.data?.created_by?.role).toBe('manager');
  });
  it('Appointment keeps an unknown allowed action as a string', () => {
    const r = Appointment.parse({ ...base, allowed_actions: ['teleport'] });
    expect(r.allowed_actions).toEqual(['teleport']);
  });
  it('BookBody rejects duration 20 and accepts 45', () => {
    const b = { provider_staff_id: ID, appointment_type_id: ID, starts_at: '2026-11-01T07:00:00Z' };
    expect(BookBody.safeParse({ ...b, duration_minutes: 20 }).success).toBe(false);
    expect(BookBody.safeParse({ ...b, duration_minutes: 45 }).success).toBe(true);
  });
  it('CancelBody requires confirmed true', () => {
    const b = { expected_version: 1, reason: 'x' };
    expect(CancelBody.safeParse({ ...b, confirmed: false }).success).toBe(false);
    expect(CancelBody.safeParse(b).success).toBe(false);
    expect(CancelBody.safeParse({ ...b, confirmed: true }).success).toBe(true);
  });
});

describe('standing series, duration (plan 19)', () => {
  const dur = { duration_minutes: 60, expected_version: 1, confirmed: true, reason: 'longer' };
  const slot = { weekday: 1, local_time: '19:00' };
  const series = {
    id: ID,
    version: 1,
    member_id: ID,
    member_name: null,
    partner_member_id: null,
    partner_name: null,
    appointment_type_id: ID,
    books_from: '2027-01-03',
    state: 'active',
    stop_reason: null,
    slots: [{ id: ID, weekday: 1, local_time: '19:00', duration_minutes: 60 }],
  };
  it('DurationBody rejects 50 and 255, an unknown key and confirmed false', () => {
    expect(DurationBody.safeParse(dur).success).toBe(true);
    expect(DurationBody.safeParse({ ...dur, duration_minutes: 50 }).success).toBe(false);
    expect(DurationBody.safeParse({ ...dur, duration_minutes: 255 }).success).toBe(false);
    expect(DurationBody.safeParse({ ...dur, extra: 1 }).success).toBe(false);
    expect(DurationBody.safeParse({ ...dur, confirmed: false }).success).toBe(false);
  });
  it('StandingSlotBody rejects weekday 7 and local_time 7:00', () => {
    expect(StandingSlotBody.safeParse(slot).success).toBe(true);
    expect(StandingSlotBody.safeParse({ ...slot, weekday: 7 }).success).toBe(false);
    expect(StandingSlotBody.safeParse({ ...slot, local_time: '7:00' }).success).toBe(false);
  });
  it('the series request bodies accept a minimal body and reject an unknown key', () => {
    const create = { member_id: ID, appointment_type_id: ID, slots: [slot] };
    expect(CreateSeriesBody.safeParse(create).success).toBe(true);
    expect(CreateSeriesBody.safeParse({ ...create, extra: 1 }).success).toBe(false);
    const change = { expected_version: 1, slots: [slot], booked_future: 'keep' };
    expect(ChangeSeriesBody.safeParse(change).success).toBe(true);
    expect(ChangeSeriesBody.safeParse({ ...change, booked_future: 'drop' }).success).toBe(false);
    expect(ChangeSeriesBody.safeParse({ ...change, extra: 1 }).success).toBe(false);
    expect(StopSeriesBody.safeParse({ expected_version: 1 }).success).toBe(true);
    expect(StopSeriesBody.safeParse({ expected_version: 1, extra: 1 }).success).toBe(false);
  });
  it('responses accept an unknown outcome and state', () => {
    const occ = { local_date: '2027-01-04', local_time: '19:00', outcome: 'paused' };
    const s = { ...series, state: 'archived', occurrences: [occ] };
    expect(StandingSeries.safeParse(s).success).toBe(true);
    expect(SeriesList.safeParse({ series: [s] }).success).toBe(true);
    expect(SeriesWriteResult.safeParse({ series, occurrences: [occ], cancelled: [ID] }).success).toBe(true);
  });
  it('a booked occurrence whose appointment the viewer cannot see has appointment_status null', () => {
    // e.g. the date was handed off to another trainer: the left join finds no visible appointment row.
    const occ = { local_date: '2026-11-01', local_time: '19:00', outcome: 'booked', appointment_id: ID, appointment_status: null };
    expect(SeriesList.safeParse({ series: [{ ...series, occurrences: [occ] }] }).success).toBe(true);
  });
});

describe('member importer (D350)', () => {
  it('credit_entry_kinds_include_import_used', () => expect(CREDIT_ENTRY_KINDS).toContain('import_used'));
});
