import { describe, expect, it } from 'vitest';
import {
  AdmissionCheckBody,
  AdmissionResult,
  Appointment,
  CreateStaffBody,
  Localities,
  MeBranch,
  Member,
  MonthlyQuery,
  MyDetails,
  MyDetailsBody,
  RegisterMemberBody,
  StaffRow,
  UpdateMemberNamesBody,
  UpdateStaffNamesBody,
  MyContactBody,
  BookBody,
  BranchInfo,
  BranchInfoBody,
  CancelBody,
  CREDIT_ENTRY_KINDS,
  ChangeSeriesBody,
  CreateSeriesBody,
  DurationBody,
  DeskDecision,
  DeskRequestList,
  DeskApproveBody,
  InboxQuery,
  MediaRef,
  Me,
  Notification,
  Ok,
  OkList,
  PreferencesBody,
  Problem,
  StaffCard,
  SignInCodeBody,
  SignInCodeIssued,
  SignInVerifyBody,
  SignoutBody,
  SeriesList,
  SeriesWriteResult,
  StandingSeries,
  StandingSlotBody,
  StopSeriesBody,
  UploadBody,
  UploadResult,
} from '../src/index.js';

const ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

describe('request schemas are strict', () => {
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

  it('SignInVerifyBody takes exactly six digits', () => {
    expect(SignInVerifyBody.safeParse({ code: '123456', install_id: ID }).success).toBe(true);
    for (const code of ['12345', '12345a', '1234567', '12 456', 123456]) {
      expect(SignInVerifyBody.safeParse({ code, install_id: ID }).success, String(code)).toBe(false);
    }
  });

  it('a refused code never appears in the issues', () => {
    const r = SignInVerifyBody.safeParse({ code: '98765x', install_id: ID });
    expect(JSON.stringify(r.error?.issues)).not.toContain('98765x');
  });

  it('AdmissionCheckBody names a branch id', () => {
    expect(AdmissionCheckBody.safeParse({ branch_id: ID }).success).toBe(true);
    expect(AdmissionCheckBody.safeParse({ branch_id: 'nope' }).success).toBe(false);
    expect(AdmissionCheckBody.safeParse({ branch_id: ID, organization_id: ID }).success).toBe(false);
  });

  it('PreferencesBody needs a language and refuses a form of address (D464)', () => {
    expect(PreferencesBody.safeParse({ expected_version: 1 }).success).toBe(false);
    expect(PreferencesBody.safeParse({ language: 'en', expected_version: 1 }).success).toBe(true);
    expect(PreferencesBody.safeParse({ form_of_address: 'feminine', expected_version: 1 }).success).toBe(false);
    expect(PreferencesBody.safeParse({ language: 'en', form_of_address: 'feminine', expected_version: 1 }).success).toBe(false);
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
    verified_phone_e164: null,
    pin_set: false,
    branches: [{ branch_id: ID, staff_roles: [] }],
    capabilities: [],
    passkey_enrollment_available: false,
    details: null,
  };

  it('Me carries details as an object or null, and requires the key', () => {
    const details = {
      kind: 'member',
      name_he: null,
      name_en: 'Dana Levi',
      gender: 'female',
      birth_date: '1990-05-17',
      email: null,
      home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב - יפו', city_en: 'Tel Aviv - Yafo', street: 'הרצל', house_number: '12א' },
      missing: ['somefuturefield'],
      locked: ['name_en', 'somefuturefield'],
    };
    expect(Me.parse({ ...me, details }).details?.gender).toBe('female');
    expect(Me.parse({ ...me, details }).details?.locked).toEqual(['name_en', 'somefuturefield']);
    expect(Me.parse({ ...me, details }).details?.home_address?.city_code).toBe(5000);
    expect(Me.safeParse({ ...me, details: { ...details, home_address: 'הרצל 1' } }).success).toBe(false);
    expect(Me.parse({ ...me, details: { ...details, home_address: null } }).details?.home_address).toBeNull();
    const { locked: _l, ...withoutLocked } = details;
    expect(Me.safeParse({ ...me, details: withoutLocked }).success).toBe(false);
    const { details: _d, ...withoutDetails } = me;
    expect(Me.safeParse(withoutDetails).success).toBe(false);
  });

  it('Me carries the verified phone as a string or null', () => {
    expect(Me.parse({ ...me, verified_phone_e164: '+972500001234' }).verified_phone_e164).toBe('+972500001234');
    expect(Me.parse(me).verified_phone_e164).toBeNull();
  });

  it('Me requires pin_set and verified_phone_e164', () => {
    const { pin_set: _pin, ...withoutPin } = me;
    expect(Me.safeParse(withoutPin).success).toBe(false);
    const { verified_phone_e164: _phone, ...withoutPhone } = me;
    expect(Me.safeParse(withoutPhone).success).toBe(false);
    expect(Me.safeParse({ ...me, verified_phone_e164: null, pin_set: false }).success).toBe(true);
  });

  it('desk approval bodies are strict and its responses parse', () => {
    const REF = 'A1B2C3';
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null, reference: REF }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: null, staff_id: ID, reference: 'a1b2c3' }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: ID, reference: REF }).success).toBe(true);
    expect(DeskApproveBody.safeParse({ member_id: null, staff_id: null, reference: REF }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, reference: REF }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null, reference: 'A1B2C' }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null, reference: 'A1B2CG' }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: 'nope', staff_id: null, reference: REF }).success).toBe(false);
    expect(DeskApproveBody.safeParse({ member_id: ID, staff_id: null, reference: REF, extra: 1 }).success).toBe(false);
    expect(DeskDecision.parse({ state: 'approved', member_id: ID }).member_id).toBe(ID);
    expect(DeskDecision.parse({ state: 'declined' }).state).toBe('declined');
    const item = { id: ID, phone_e164: '+972500009999', requested_at: '2027-01-03T03:00:00Z', member: null, staff: null, version: 1, kind: 'sign_in', client: 'android' };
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

describe('small picture versions (D429)', () => {
  const media = { media_id: ID, url: 'https://x/y', expires_at: '2026-10-25T00:15:00Z', content_type: 'image/png', byte_size: 5 };
  const main = { purpose: 'branch_gallery', content_type: 'image/jpeg', byte_size: 900_000 };

  it('MediaRef takes small_url as a string, null, or not at all', () => {
    expect(MediaRef.safeParse(media).success).toBe(true);
    expect(MediaRef.safeParse({ ...media, small_url: null }).success).toBe(true);
    const r = MediaRef.safeParse({ ...media, small_url: 'https://x/s' });
    expect(r.success && r.data.small_url).toBe('https://x/s');
    expect(MediaRef.safeParse({ ...media, small_url: 3 }).success).toBe(false);
  });

  it('UploadBody takes an optional strict small block that is a JPEG of at least one byte', () => {
    expect(UploadBody.safeParse(main).success).toBe(true);
    expect(UploadBody.safeParse({ ...main, small: { content_type: 'image/jpeg', byte_size: 20_000 } }).success).toBe(true);
    expect(UploadBody.safeParse({ ...main, small: { content_type: 'image/png', byte_size: 20_000 } }).success).toBe(false);
    expect(UploadBody.safeParse({ ...main, small: { content_type: 'image/jpeg', byte_size: 0 } }).success).toBe(false);
    expect(UploadBody.safeParse({ ...main, small: { content_type: 'image/jpeg', byte_size: 5, extra: 1 } }).success).toBe(false);
    expect(UploadBody.safeParse({ ...main, small: { content_type: 'image/jpeg' } }).success).toBe(false);
  });

  it('UploadResult takes an optional small block with its own media_id and URL', () => {
    const base = { media_id: ID, upload_url: 'https://u/1', expires_at: 'a' };
    expect(UploadResult.safeParse(base).success).toBe(true);
    const r = UploadResult.safeParse({ ...base, small: { media_id: ID, upload_url: 'https://u/2', expires_at: 'a' } });
    expect(r.success && r.data.small?.upload_url).toBe('https://u/2');
    expect(UploadResult.safeParse({ ...base, small: { media_id: ID } }).success).toBe(false);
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
      phones: { customer_service: null, whatsapp: null },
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
      customer_service_phone_e164: null,
      whatsapp_phone_e164: '+972500000009',
      expected_version: 1,
    };
    expect(BranchInfoBody.safeParse(body).success).toBe(true);
    expect(BranchInfoBody.safeParse({ ...body, background_media_id: null }).success).toBe(true);
    expect(BranchInfoBody.safeParse({ ...body, background_media_id: 'nope' }).success).toBe(false);
    expect(BranchInfoBody.safeParse({ ...body, reception_phone_e164: null }).success).toBe(false);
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

describe('home address (D507)', () => {
  const sent = { expected_version: 1 };

  it('MyContactBody takes the address as an object, null to clear it, and no keys it does not know', () => {
    expect(MyContactBody.safeParse({ ...sent, home_address: { city_code: 5000, street: 'x' } }).success).toBe(true);
    expect(MyContactBody.safeParse({ ...sent, home_address: {} }).success).toBe(true);
    expect(MyContactBody.safeParse({ ...sent, home_address: null }).success).toBe(true);
    expect(MyContactBody.safeParse({ ...sent, home_address: 'text' }).success).toBe(false);
    expect(MyContactBody.safeParse({ ...sent, home_address: { country: 'IL' } }).success).toBe(false);
    expect(MyContactBody.safeParse(sent).success).toBe(false);
  });

  it('Localities is a list of codes with a Hebrew name and an English one or null', () => {
    const list = { localities: [{ code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' }, { code: 1, name_he: 'א', name_en: null }] };
    expect(Localities.parse(list).localities).toHaveLength(2);
    expect(Localities.safeParse({ localities: [{ code: 1.5, name_he: 'א', name_en: null }] }).success).toBe(false);
  });
});

describe('first and last names (Q1, D542)', () => {
  const parts = { first_name_he: 'אנה מריה', last_name_he: 'כהן', first_name_en: 'Anna', last_name_en: 'Cohen' };
  const details = { gender: 'female', birth_date: '1990-05-17', email: null, home_address: null, expected_version: 1 };

  it('old_bodies_still_parse', () => {
    expect(MyDetailsBody.safeParse({ ...details, name_he: 'דנה לוי', name_en: null }).success).toBe(true);
    expect(UpdateMemberNamesBody.safeParse({ name_he: 'דנה לוי', name_en: 'Dana Levi', expected_member_version: 1 }).success).toBe(true);
    expect(UpdateStaffNamesBody.safeParse({ name_he: null, name_en: 'Dana Levi', expected_version: 1 }).success).toBe(true);
    expect(RegisterMemberBody.safeParse({ phone_e164: '+972500001234', client_number: '1234', name_he: 'דנה לוי' }).success).toBe(true);
  });

  it('parts_bodies_parse_without_legacy_keys', () => {
    expect(MyDetailsBody.parse({ ...details, ...parts })).toMatchObject(parts);
    expect(MyDetailsBody.safeParse({ ...details, first_name_he: 'דנה', last_name_he: null, first_name_en: null, last_name_en: null }).success).toBe(true);
    expect(UpdateMemberNamesBody.parse({ ...parts, expected_member_version: 1 })).toMatchObject(parts);
    expect(UpdateMemberNamesBody.safeParse({ first_name_he: null, last_name_he: null, first_name_en: 'Dana', last_name_en: 'Levi', expected_member_version: 1 }).success).toBe(true);
    expect(UpdateStaffNamesBody.parse({ ...parts, expected_version: 1 })).toMatchObject(parts);
    expect(RegisterMemberBody.parse({ phone_e164: '+972500001234', client_number: '1234', ...parts })).toMatchObject(parts);
    expect(CreateStaffBody.parse({ phone_e164: '+972500001234', roles: ['trainer'], ...parts })).toMatchObject(parts);
    // an unknown key is still refused
    expect(UpdateMemberNamesBody.safeParse({ ...parts, middle_name_he: 'x', expected_member_version: 1 }).success).toBe(false);
  });

  it('create_bodies_refuse_a_51_character_part', () => {
    const long = 'a'.repeat(51);
    const member = { phone_e164: '+972500001234', client_number: '1234' };
    const staff = { phone_e164: '+972500001234', roles: ['trainer'] };
    expect(RegisterMemberBody.safeParse({ ...member, first_name_en: 'a'.repeat(50), last_name_en: 'Levi' }).success).toBe(true);
    expect(RegisterMemberBody.safeParse({ ...member, first_name_en: long, last_name_en: 'Levi' }).success).toBe(false);
    expect(CreateStaffBody.safeParse({ ...staff, first_name_en: 'Dana', last_name_en: long }).success).toBe(false);
    expect(MyDetailsBody.safeParse({ ...details, first_name_en: long, last_name_en: 'Levi' }).success).toBe(false);
  });

  it('responses_parse_with_and_without_parts', () => {
    expect(MyDetails.parse({ kind: 'member', name_he: 'אנה מריה כהן', name_en: null, gender: null, birth_date: null, email: null, home_address: null, missing: [], locked: [], ...parts, first_name_en: null, last_name_en: null })).toMatchObject({ ...parts, first_name_en: null, last_name_en: null });
    expect(MyDetails.safeParse({ kind: 'member', name_he: null, name_en: null, gender: null, birth_date: null, email: null, home_address: null, missing: [], locked: [] }).success).toBe(true);
    expect(MeBranch.parse({ branch_id: ID, staff_roles: [], member_first_name: 'אנה מריה', staff_first_name: 'Anna' })).toMatchObject({ member_first_name: 'אנה מריה', staff_first_name: 'Anna' });
    expect(MeBranch.parse({ branch_id: ID, staff_roles: [] }).member_first_name).toBeUndefined();
    const row = { staff_id: ID, staff_number: 1, display_name: 'Anna Cohen', phone_e164: null, state: 'active', roles: [], version: 1 };
    expect(StaffRow.parse({ ...row, ...parts })).toMatchObject(parts);
    expect(StaffRow.parse(row).first_name_he).toBeUndefined();
    const member = Member.shape;
    for (const key of Object.keys(parts)) expect(Object.keys(member)).toContain(key);
    expect(Object.keys(Member.shape).slice(-4)).toEqual(Object.keys(parts));
    expect(Object.keys(StaffRow.shape).slice(-4)).toEqual(Object.keys(parts));
    expect(Object.keys(MyDetails.shape).slice(-4)).toEqual(Object.keys(parts));
    expect(Object.keys(MeBranch.shape).slice(-2)).toEqual(['member_first_name', 'staff_first_name']);
    expect(Appointment.shape.member.parse({ id: ID, display_name: 'Anna Cohen', first_name: 'Anna' })).toEqual({ id: ID, display_name: 'Anna Cohen', first_name: 'Anna' });
    expect(Appointment.shape.member.parse({ id: ID })).toEqual({ id: ID });
  });
});

describe('monthly totals query (S10, D518)', () => {
  const issues = (from: string) => {
    const r = MonthlyQuery.safeParse({ from, to: '2026-11' });
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('a day or a month passes', () => {
    expect(issues('2026-11-10')).toEqual([]);
    expect(issues('2026-11')).toEqual([]);
    expect(issues('2028-02-29')).toEqual([]);
  });

  it('a value that is no day and no month gives one issue for its field, not two', () => {
    for (const bad of ['2026-02-30', '0000-01-01', '2026-13-01', '2026-11-1', 'x']) {
      expect(issues(bad), bad).toEqual(['from']);
    }
  });
});
