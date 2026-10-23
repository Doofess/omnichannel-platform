import { describe, expect, it } from 'vitest';
import {
  AdmissionCheckBody,
  AdmissionResult,
  InboxQuery,
  Me,
  Notification,
  Ok,
  OkList,
  PhoneChallengeBody,
  PhoneVerifyBody,
  PreferencesBody,
  Problem,
  SignoutBody,
  SignupProfileBody,
  StaffChallengeBody,
  StaffVerifyBody,
} from '../src/index.js';

const ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

describe('request schemas are strict', () => {
  it('PhoneChallengeBody takes an E.164 number and nothing else', () => {
    expect(PhoneChallengeBody.safeParse({ phone_e164: '+972500009999' }).success).toBe(true);
    expect(PhoneChallengeBody.safeParse({ phone_e164: '0500009999' }).success).toBe(false);
    expect(PhoneChallengeBody.safeParse({ phone_e164: '+972500009999', extra: 1 }).success).toBe(false);
  });

  it('PhoneVerifyBody and StaffVerifyBody take exactly six digits', () => {
    expect(PhoneVerifyBody.safeParse({ code: '123456' }).success).toBe(true);
    for (const code of ['12345', '12345a', '1234567', '12 456', 123456]) {
      expect(PhoneVerifyBody.safeParse({ code }).success, String(code)).toBe(false);
    }
    expect(StaffVerifyBody.safeParse({ sms_code: '000000' }).success).toBe(true);
    expect(StaffVerifyBody.safeParse({ sms_code: '12345' }).success).toBe(false);
    expect(StaffVerifyBody.safeParse({ code: '123456' }).success).toBe(false);
  });

  it('a refused code never appears in the issues', () => {
    const r = PhoneVerifyBody.safeParse({ code: '98765x' });
    expect(JSON.stringify(r.error?.issues)).not.toContain('98765x');
  });

  it('AdmissionCheckBody and StaffChallengeBody name a branch id', () => {
    expect(AdmissionCheckBody.safeParse({ branch_id: ID }).success).toBe(true);
    expect(AdmissionCheckBody.safeParse({ branch_id: 'nope' }).success).toBe(false);
    expect(AdmissionCheckBody.safeParse({ branch_id: ID, organization_id: ID }).success).toBe(false);
    expect(StaffChallengeBody.safeParse({ branch_id: ID, method: 'sms' }).success).toBe(true);
    expect(StaffChallengeBody.safeParse({ branch_id: ID, method: 'passkey' }).success).toBe(true);
    expect(StaffChallengeBody.safeParse({ branch_id: ID, method: 'carrier-pigeon' }).success).toBe(false);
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
    branches: [{ branch_id: ID, staff_roles: [], staff_step_up_required: false }],
    capabilities: [],
    passkey_enrollment_available: false,
  };

  it('Me carries the verified phone as a string or null; a server without the field (rollback) parses as null', () => {
    expect(Me.parse({ ...me, verified_phone_e164: '+972500001234' }).verified_phone_e164).toBe('+972500001234');
    expect(Me.parse(me).verified_phone_e164).toBeNull();
    const { verified_phone_e164: _omitted, ...without } = me;
    expect(Me.parse(without).verified_phone_e164).toBeNull();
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
      branches: [{ branch_id: ID, staff_roles: ['trainer', 'night_owl'], staff_step_up_required: true, extra: 1 }],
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
