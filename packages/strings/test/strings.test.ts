import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLOUR_KEYS, STAFF_ROLES, ERROR_HTTP_STATUS, type ErrorCode, type Form } from '@omni/booking-domain';
import { en, he, errorMessage, fill, formFor, t, type StringKey } from '../src/index.js';

const FORMS: Form[] = ['masculine', 'feminine', 'slash'];
const LRI = '⁦';
const PDI = '⁩';

describe('catalogs', () => {
  it('keep no form-of-address copy (D464)', () => {
    for (const catalog of [en, he]) {
      expect(Object.keys(catalog).filter((k) => k.startsWith('formOfAddress.') || k.startsWith('account.form.'))).toEqual([]);
    }
  });

  it('every en key exists in he and vice versa', () => {
    expect(Object.keys(he).sort()).toEqual(Object.keys(en).sort());
  });

  it('the client move confirmation has a singular line for one frozen workout, without a count (D500)', () => {
    for (const catalog of [en, he]) {
      const many = catalog['staff.clientMove.body'];
      const one = catalog['staff.clientMove.bodyOne'];
      expect(typeof many, 'body').toBe('string');
      expect(typeof one, 'bodyOne').toBe('string');
      expect(many as string).toContain('{count}');
      expect(one as string).not.toContain('{count}');
      expect(one).not.toBe(many);
    }
  });

  it('every gendered he entry has all three non-empty forms', () => {
    for (const [key, value] of Object.entries(he)) {
      if (typeof value === 'string') {
        expect(value.length, key).toBeGreaterThan(0);
      } else {
        for (const f of FORMS) expect(value[f]?.length, `${key}.${f}`).toBeGreaterThan(0);
      }
    }
    for (const [key, value] of Object.entries(en)) expect(value.length, key).toBeGreaterThan(0);
  });

  it('every staff role has an account.role label in en and he', () => {
    for (const r of STAFF_ROLES) {
      expect(en[`account.role.${r}` as StringKey], r).toBeTruthy();
      expect(he[`account.role.${r}` as StringKey], r).toBeTruthy();
    }
    expect(en['account.role.manager']).toBe('Branch manager');
  });

  it('a closed desk request reads neutrally, for members and staff', () => {
    expect(errorMessage('DESK_REQUEST_CLOSED', { lang: 'en', form: 'slash' })).toBe('This request is no longer open.');
  });

  it('has Hebrew and English copy for every ErrorCode', () => {
    for (const code of Object.keys(ERROR_HTTP_STATUS) as ErrorCode[]) {
      for (const lang of ['he', 'en'] as const) {
        for (const form of FORMS) {
          expect(errorMessage(code, { lang, form }).length, `${code}/${lang}/${form}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('never says SMS: the code channel is WhatsApp only (D200)', () => {
    const SMS = /sms|מסרון/i;
    for (const [lang, cat] of [['en', en], ['he', he]] as const) {
      for (const [key, value] of Object.entries(cat)) {
        const forms = typeof value === 'string' ? [value] : Object.values(value);
        for (const v of forms) expect(SMS.test(v), `${lang}:${key}`).toBe(false);
      }
    }
    for (const code of Object.keys(ERROR_HTTP_STATUS) as ErrorCode[]) {
      for (const lang of ['he', 'en'] as const) {
        for (const form of FORMS) {
          expect(SMS.test(errorMessage(code, { lang, form })), `${code}/${lang}/${form}`).toBe(false);
        }
      }
    }
  });
});

describe('English wording (S12)', () => {
  it('says session, never workout, and reception, never front desk', () => {
    const bad = /workout|front desk/i;
    for (const [key, value] of Object.entries(en)) expect(bad.test(value), key).toBe(false);
    for (const code of Object.keys(ERROR_HTTP_STATUS) as ErrorCode[]) {
      expect(bad.test(errorMessage(code, { lang: 'en', form: 'slash' })), code).toBe(false);
    }
  });

  it('SESSION_REVOKED does not call being signed in a session', () => {
    expect(errorMessage('SESSION_REVOKED', { lang: 'en', form: 'slash' })).not.toMatch(/session/i);
  });
});

describe('formFor', () => {
  it('maps missing and prefer_not_to_say to slash', () => {
    expect(formFor(undefined)).toBe('slash');
    expect(formFor(null)).toBe('slash');
    expect(formFor('prefer_not_to_say')).toBe('slash');
    expect(formFor('masculine')).toBe('masculine');
    expect(formFor('feminine')).toBe('feminine');
  });
});

describe('t', () => {
  it('renders the S-03 pending text per form', () => {
    const slash = t('pending.body', { lang: 'he', form: 'slash' });
    const fem = t('pending.body', { lang: 'he', form: 'feminine' });
    const masc = t('pending.body', { lang: 'he', form: 'masculine' });
    expect(slash).toContain('פנה/י');
    expect(fem).toContain('פני');
    expect(fem).not.toContain('/');
    expect(masc).toContain('פנה ');
    expect(masc).not.toContain('/');
  });

  it("marks the viewer's own staff row with you, by form of address (L14, D438)", () => {
    expect(t('staff.you', { lang: 'he', form: 'masculine' })).toBe('(אתה)');
    expect(t('staff.you', { lang: 'he', form: 'feminine' })).toBe('(את)');
    expect(t('staff.you', { lang: 'he', form: 'slash' })).toBe('(את/ה)');
    expect(t('staff.you', { lang: 'en', form: 'slash' })).toBe('(you)');
  });

  it('isolates the phone number as LTR', () => {
    const s = t('phone.codeSentTo', { lang: 'he', form: 'slash' }, { phone: '+972500009999' });
    expect(s).toContain(`${LRI}+972500009999${PDI}`);
    expect(t('phone.codeSentTo', { lang: 'en', form: 'slash' }, { phone: '+972500009999' })).toContain(
      `${LRI}+972500009999${PDI}`,
    );
  });

  it('does not isolate other args such as seconds', () => {
    expect(t('common.tryAgainIn', { lang: 'en', form: 'slash' }, { seconds: 30 })).toBe('You can try again in 30 s');
  });

  it('throws on a missing arg', () => {
    expect(() => t('phone.codeSentTo', { lang: 'he', form: 'slash' })).toThrow();
  });

  it('a release build shows the placeholder instead of crashing on a missing arg', () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(t('phone.codeSentTo', { lang: 'en', form: 'slash' })).toContain('{phone}');
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  it('every key resolves in both languages when all its args are supplied', () => {
    const args = { tenure: '2 years', years: '2 years', months: '3 months', minutes: 15, phone: '+972500009999', seconds: 5, email: 'a@b.c', code: '123456', date: '25.10', time: '09:00', name: 'Dana', reference: 'A1B2C3', n: 3, used: 2, count: 10, trainer: 'Noa', type: 'Personal', day: 'Sun', reason: 'x', a: 'Dana', b: 'Eli', weekday: 'Mon', month: 'Nov', year: 2026, from: 2, to: 8, fromMonth: 'Nov', toMonth: 'Dec', fromYear: 2026, toYear: 2027, member: 'Dana', state: 'x', assigned: 'Rina', chosen: 'Avi', page: 1, total: 3, size: 12, level: 2, price: '2,100', when: 'Sun 09:00', kind: 'Personal', item: 'Personal, pack of 12, level 2', old: '2,000', new: '2,100', personal: 1, couples: 2, number: 7, roles: 'Trainer', version: '0.2.0', percent: 42, giver: 'Noa', greeting: 'Good morning', he: 'Dana', en: 'Dana', terms: 'Terms', privacy: 'Privacy', partner: 'Eli', label: 'Email', value: 'a@b.c' };
    for (const key of Object.keys(en) as StringKey[]) {
      for (const lang of ['he', 'en'] as const) {
        expect(t(key, { lang, form: 'slash' }, args).length).toBeGreaterThan(0);
      }
    }
  });

  it('the legal line reads as one sentence around its two link names (D453)', () => {
    for (const lang of ['he', 'en'] as const) {
      const ctx = { lang, form: 'slash' } as const;
      const line = t('legal.agree', ctx, { terms: t('legal.terms', ctx), privacy: t('legal.privacy', ctx) });
      expect(line).toBe(
        lang === 'he'
          ? 'המשך הכניסה מהווה הסכמה לתנאי השימוש ולמדיניות הפרטיות.'
          : 'By continuing you agree to the Terms of use and the Privacy policy.',
      );
    }
  });
});

describe('final copy (D204)', () => {
  it('no Hebrew source line is marked as draft copy', () => {
    for (const f of ['catalog.he.ts', 'errors.ts']) {
      const lines = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').split(/\r?\n/);
      expect(
        lines.filter((l) => l.includes('draft copy')),
        f,
      ).toEqual([]);
    }
  });

  it('fills every occurrence of a repeated placeholder', () => {
    const text = fill('{name} and {name} again', { name: 'Dana' }, 'he');
    expect(text).not.toContain('{name}');
    expect(text.split('Dana').length - 1).toBe(2);
  });
});

describe('copy about a member (D149, D152)', () => {
  const MEMBER_KEYS: StringKey[] = [
    'partner.self',
    'partner.linked',
    'couples.notLinked',
    'standing.skip.MEMBER_OVERLAP',
    'standing.noAccess',
  ];

  it('names the member in the masculine, the feminine or the slash form', () => {
    for (const key of MEMBER_KEYS) {
      const m = t(key, { lang: 'he', form: 'masculine' });
      const f = t(key, { lang: 'he', form: 'feminine' });
      const s = t(key, { lang: 'he', form: 'slash' });
      expect(m, key).not.toBe(f);
      expect(m, key).not.toContain('/');
      expect(f, key).not.toContain('/');
      expect(s, key).toContain('/');
    }
  });

  it('standing.noAccess agrees with its noun', () => {
    expect(t('standing.noAccess', { lang: 'he', form: 'masculine' })).toContain('המתאמן הזה');
    expect(t('standing.noAccess', { lang: 'he', form: 'feminine' })).toContain('המתאמנת הזאת');
    expect(t('standing.noAccess', { lang: 'he', form: 'slash' })).not.toContain('הזה');
  });

  it('standing.managerReason addresses the viewer', () => {
    expect(t('standing.managerReason', { lang: 'he', form: 'masculine' })).toBe('כמנהל צריך לציין סיבה.');
    expect(t('standing.managerReason', { lang: 'he', form: 'feminine' })).toBe('כמנהלת צריך לציין סיבה.');
  });

  it('reassign.noteCouple has a singular subject for its verb', () => {
    expect(t('reassign.noteCouple', { lang: 'he', form: 'slash' })).not.toContain('יעברו');
  });
});

describe('colour and observance copy (plan 22)', () => {
  const OBSERVANCE_KEYS = ['rosh_hashana_eve', 'rosh_hashana', 'tzom_gedaliah', 'yom_kippur_eve', 'yom_kippur', 'sukkot_eve', 'sukkot', 'sukkot_chol_hamoed', 'simchat_torah', 'chanukah', 'asara_betevet', 'tu_bishvat', 'taanit_esther', 'purim', 'shushan_purim', 'pesach_eve', 'pesach', 'pesach_chol_hamoed', 'pesach_seventh', 'yom_hashoah', 'yom_hazikaron', 'yom_haatzmaut', 'lag_baomer', 'yom_yerushalayim', 'shavuot_eve', 'shavuot', 'tzom_tammuz', 'tisha_bav_eve', 'tisha_bav', 'tu_bav', 'rabin_day', 'oct7_memorial'];

  it('names every palette colour in both languages', () => {
    for (const key of COLOUR_KEYS) {
      expect(he[('colour.name.' + key) as StringKey], key).toBeTruthy();
      expect(en[('colour.name.' + key) as StringKey], key).toBeTruthy();
    }
  });

  it('names every observance in both languages', () => {
    for (const key of OBSERVANCE_KEYS) {
      expect(he[('observance.' + key) as StringKey], key).toBeTruthy();
      expect(en[('observance.' + key) as StringKey], key).toBeTruthy();
    }
  });

  it('reads the final copy', () => {
    expect(t('observance.tisha_bav', { lang: 'he', form: 'slash' })).toBe('תשעה באב');
    expect(t('colours.hint', { lang: 'he', form: 'slash' })).toBe('הצבעים נראים רק לך.');
    expect(t('observance.shift.later', { lang: 'he', form: 'slash' })).toBe(' (נדחה)');
  });
});

describe('Hebrew prefix hyphen', () => {
  const h = (tpl: string, args: Record<string, string>) => fill(tpl, args, 'he');
  it('hyphenates a prefix before a non-Hebrew value only', () => {
    expect(h('ל{name}', { name: 'Synthetic Trainer Desk' })).toBe('ל-Synthetic Trainer Desk');
    expect(h('ל{name}', { name: 'נועה' })).toBe('לנועה');
    expect(h('גם ל{name}', { name: 'Synthetic' })).toBe('גם ל-Synthetic');
    expect(h('ב{time}', { time: '18:00' })).toBe('ב-18:00');
    expect(h('ל-{name}', { name: 'Synthetic' })).toBe('ל-Synthetic');
    expect(h('של {name}', { name: 'Synthetic' })).toBe('של Synthetic');
    expect(h('ל{phone}', { phone: '+972501234567' })).toBe(`ל-${LRI}+972501234567${PDI}`);
  });
  it('leaves non-prefix words and English untouched', () => {
    expect(h('של{name}', { name: 'Synthetic' })).toBe('שלSynthetic');
    expect(h('כמו{x}', { x: 'Synthetic' })).toBe('כמוSynthetic');
    expect(h('ל{name} {x}', { name: 'Synthetic', x: 'Desk' })).toBe('ל-Synthetic Desk');
  });
  it('reaches the rule through t() for Hebrew only', () => {
    const he = t('feedback.handedOff', { lang: 'he', form: 'slash' }, { name: 'Synthetic Trainer' });
    expect(he).toBe('התור הועבר ל-Synthetic Trainer');
    expect(t('feedback.handedOff', { lang: 'en', form: 'slash' }, { name: 'Synthetic Trainer' })).not.toContain('-');
  });
  it('leaves English untouched', () => {
    expect(fill('to {name}', { name: 'Synthetic' }, 'en')).toBe('to Synthetic');
    expect(fill('ל{name}', { name: 'Synthetic' }, 'en')).toBe('ל{name}'.replace('{name}', 'Synthetic'));
  });
});

describe('sign-in removal (plan R)', () => {
  const REMOVED_KEYS = [
    'signIn.google',
    'signIn.apple',
    'signIn.emailPassword',
    'signIn.signUp',
    'signIn.email',
    'signIn.password',
    'signIn.submit',
    'signIn.forgotPassword',
    'signIn.resetSent',
    'signIn.checkEmail',
    'signIn.wrongCredentials',
    'signIn.enterEmail',
    'signIn.emailNotConfirmed',
    'signIn.confirmed',
    'resetPassword.title',
    'resetPassword.field',
    'resetPassword.submit',
    'resetPassword.done',
    'resetPassword.linkInvalid',
    'deskPending.checkAgain',
    'deskPending.expired',
    'desk.confirmApprove',
  ];
  const REMOVED_CODES = [
    'RECENT_AUTH_REQUIRED',
    'EMAIL_VERIFICATION_REQUIRED',
    'PHONE_CHANGE_NOT_ALLOWED',
  ];

  it('the removed sign-in keys are gone', () => {
    for (const key of REMOVED_KEYS) {
      expect(key in en, `en ${key}`).toBe(false);
      expect(key in he, `he ${key}`).toBe(false);
    }
  });

  it('removed error codes have no text', () => {
    const source = readFileSync(new URL('../src/errors.ts', import.meta.url), 'utf8');
    for (const code of REMOVED_CODES) {
      expect(new RegExp(`^\\s+${code}:`, 'm').test(source), code).toBe(false);
      expect(code in ERROR_HTTP_STATUS, code).toBe(false);
    }
  });

  it('DESKTOP_CODE_REQUIRED reads the approved text', () => {
    expect(errorMessage('DESKTOP_CODE_REQUIRED', { lang: 'en', form: 'slash' })).toBe(
      'A new WhatsApp code is needed first. Request a code and try again.',
    );
    expect(errorMessage('DESKTOP_CODE_REQUIRED', { lang: 'he', form: 'masculine' })).toBe(
      'צריך קודם קוד אימות חדש בוואטסאפ. בקש קוד ונסה שוב.',
    );
    expect(errorMessage('DESKTOP_CODE_REQUIRED', { lang: 'he', form: 'feminine' })).toBe(
      'צריך קודם קוד אימות חדש בוואטסאפ. בקשי קוד ונסי שוב.',
    );
    expect(errorMessage('DESKTOP_CODE_REQUIRED', { lang: 'he', form: 'slash' })).toBe(
      'צריך קודם קוד אימות חדש בוואטסאפ. בקש/י קוד ונסה/י שוב.',
    );
  });
});

describe('tour copy (D396-D404)', () => {
  const KEYS = Object.keys(en).filter((k) => k.startsWith('tours.')) as StringKey[];

  it('has the tour keys in both languages, including the four notice labels', () => {
    for (const k of ['tours.label', 'tours.filter', 'tours.erased', 'tours.a11y', 'tours.a11yErased', 'tours.notice.tour_taken_from_you']) {
      expect(KEYS).toContain(k);
    }
    for (const n of ['tour_booked_for_you', 'tour_moved_for_you', 'tour_cancelled_for_you', 'tour_taken_from_you']) {
      expect(en[`tours.notice.${n}` as StringKey], n).toBeTruthy();
      expect(he[`tours.notice.${n}` as StringKey], n).toBeTruthy();
    }
  });

  it('the giver label and error are neutral wording, not a slash form', () => {
    expect(he['tours.giver']).toBe('הסיור עם');
    expect(errorMessage('TOUR_GIVER_INVALID', { lang: 'he', form: 'slash' })).toBe('ניתן לקבוע סיור רק למי שיש תפקיד קבלה פעיל בסניף.');
  });

  it('no tour Hebrew key has a slash form', () => {
    for (const k of KEYS) {
      const v = he[k];
      for (const text of typeof v === 'string' ? [v] : Object.values(v)) expect(/[א-ת]\/[א-ת]/.test(text), k).toBe(false);
    }
  });

  it('Hebrew never names the guest with a gendered noun or verb', () => {
    const GENDERED = /מבקר|אורח|מתעניין|הגיע|הצטרף/;
    // The arrival switch reads "הגיע" / "לא הגיע", masculine as the user wrote it on 2026-11-19 (D478).
    const WRITTEN_BY_USER = ['tours.attendance.came', 'tours.attendance.didnt'];
    for (const k of KEYS) {
      if (WRITTEN_BY_USER.includes(k)) continue;
      const v = he[k];
      for (const text of typeof v === 'string' ? [v] : Object.values(v)) expect(GENDERED.test(text), k).toBe(false);
    }
    expect(he['tours.attendance.came']).toBe('הגיע');
    expect(he['tours.attendance.didnt']).toBe('לא הגיע');
    expect(he['tours.joined.yes']).toBe('נרשם');
    expect(he['tours.joined.no']).toBe('לא נרשם');
    expect(he['tours.erased']).toBe('פרטי הקשר נמחקו');
    expect(he['tours.label']).toBe('סיור');
  });

  it('keeps the same placeholders in both languages', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of KEYS) {
      const v = he[k];
      for (const text of typeof v === 'string' ? [v] : Object.values(v)) expect(ph(text), k).toBe(ph(en[k]));
    }
  });
});

describe('direct guidance (D462)', () => {
  // The review file's "Kept as is" section: statements, rules and refusals where "ניתן" is not guidance.
  const KEPT_KEYS = [
    'booking.counsellingExpired',
    'appointments.trainerMissing',
    'memberAdmin.activateBody',
    'memberAdmin.deactivateBody',
    'standing.noProfile',
    'cardEdit.mediaNeedsRole',
    'auth.staffOnly.body',
    'sessions.revokeConfirm',
    'purchases.givenBy',
    'update.failed',
  ];
  const KEPT_ERRORS = [
    'REQUEST_OWN',
    'LAST_OWN_MANAGER_ROLE',
    'PHONE_CHANGE_NEEDS_RECOVERY',
    'AVAILABILITY_HAS_BOOKINGS',
    'COUPLE_REQUIRED',
    'COUPLE_HAS_FUTURE_SESSIONS',
    'COUPLE_MEMBER_INACTIVE',
    'CERTIFICATE_LIMIT',
    'PARTNER_INACTIVE',
    'MEMBER_INACTIVE',
    'TRAINER_NOT_ASSIGNED',
    'PACKAGE_EXPIRED',
    'PARTNER_PACKAGE_EXPIRED',
    'TOUR_GIVER_INVALID',
  ];
  // The slash form keeps "ניתן" where the direct verb ends in a final letter (.claude/rules/strings.md).
  const STAR_KEYS = ['booking.noCounselling', 'visibility.unchanged', 'branch.location.clickHint', 'auth.setPin.body'];
  const GUIDANCE = /(?<!לא )ניתן ל/;

  it('"ניתן ל" appears only in the kept keys', () => {
    for (const [key, value] of Object.entries(he)) {
      if (KEPT_KEYS.includes(key)) continue;
      const forms = typeof value === 'string' ? { masculine: value, feminine: value, slash: value } : value;
      for (const f of FORMS) {
        if (STAR_KEYS.includes(key) && f === 'slash') {
          expect(GUIDANCE.test(forms[f]), `${key}.${f} keeps it`).toBe(true);
          continue;
        }
        expect(GUIDANCE.test(forms[f]), `${key}.${f}`).toBe(false);
      }
    }
    for (const code of Object.keys(ERROR_HTTP_STATUS)) {
      if (KEPT_ERRORS.includes(code)) continue;
      for (const f of FORMS) {
        expect(GUIDANCE.test(errorMessage(code as ErrorCode, { lang: 'he', form: f })), `${code}.${f}`).toBe(false);
      }
    }
  });

  it('the approved rows read as approved', () => {
    const rows: Record<string, [string, string, string]> = {
      'phone.neutral': [
        'אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פנה לקבלה בסניף.',
        'אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פני לקבלה בסניף.',
        'אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? פנה/י לקבלה בסניף.',
      ],
      'appointments.noTrainer': [
        'עדיין לא שויך אליך מאמן. כתוב לנו בוואטסאפ.',
        'עדיין לא שויך אליך מאמן. כתבי לנו בוואטסאפ.',
        'עדיין לא שויך אליך מאמן. כתוב/י לנו בוואטסאפ.',
      ],
      'branchEdit.phoneInvalid': [
        'הקלד מספר טלפון תקין, למשל 050-123-4567.',
        'הקלידי מספר טלפון תקין, למשל 050-123-4567.',
        'הקלד/י מספר טלפון תקין, למשל 050-123-4567.',
      ],
      'booking.noCounselling': [
        'לא נשארו פגישות ייעוץ בחבילה. הוסף חבילה בכרטיס המנוי.',
        'לא נשארו פגישות ייעוץ בחבילה. הוסיפי חבילה בכרטיס המנוי.',
        'לא נשארו פגישות ייעוץ בחבילה. ניתן להוסיף חבילה בכרטיס המנוי.',
      ],
    };
    for (const [key, texts] of Object.entries(rows)) {
      const value = he[key as StringKey] as Record<Form, string>;
      expect([value.masculine, value.feminine, value.slash], key).toEqual(texts);
    }
  });
});

describe('a wrong code reads the one hint for everyone (D463)', () => {
  it('CHALLENGE_INVALID is the same hint on every path', () => {
    expect(errorMessage('CHALLENGE_INVALID', { lang: 'he', form: 'masculine' })).toBe('הקוד שגוי, או שהמספר לא רשום אצלנו. נסה שוב או פנה לקבלה.');
    expect(errorMessage('CHALLENGE_INVALID', { lang: 'he', form: 'feminine' })).toBe('הקוד שגוי, או שהמספר לא רשום אצלנו. נסי שוב או פני לקבלה.');
    expect(errorMessage('CHALLENGE_INVALID', { lang: 'he', form: 'slash' })).toBe('הקוד שגוי, או שהמספר לא רשום אצלנו. נסה/י שוב או פנה/י לקבלה.');
    expect(errorMessage('CHALLENGE_INVALID', { lang: 'en', form: 'slash' })).toBe(
      'The code is wrong, or the number is not registered with us. Try again or ask at reception.',
    );
  });

  it('phone.wrongCode stays, unchanged, for the known-number screens', () => {
    expect(en['phone.wrongCode']).toBe('The code is wrong. Check it and try again.');
    expect(he['phone.wrongCode']).toEqual({
      masculine: 'הקוד שגוי. נסה שוב.',
      feminine: 'הקוד שגוי. נסי שוב.',
      slash: 'הקוד שגוי. נסה/י שוב.',
    });
  });
});

describe('branch chooser texts (S03 part 2)', () => {
  const approved: [StringKey, string, string][] = [
    ['branch.choose.title', 'Choose a Branch', 'בחירת סניף'],
    ['settings.switchBranch', 'Switch branch', 'החלפת סניף'],
    [
      'staff.access.confirmBody',
      "This account can't sign in to this branch and is signed out of this branch on every device. Roles are kept and come back when access is turned on.",
      'לא ניתן יהיה להתחבר לסניף הזה עם החשבון הזה. החשבון ינותק מהסניף הזה בכל המכשירים. התפקידים נשמרים וחוזרים כשהגישה מוחזרת.',
    ],
  ];

  it.each(approved)('%s reads as the user approved it, the same for every form of address', (key, enText, heText) => {
    expect(t(key, { lang: 'en', form: 'slash' })).toBe(enText);
    for (const form of FORMS) expect(t(key, { lang: 'he', form })).toBe(heText);
  });
});
