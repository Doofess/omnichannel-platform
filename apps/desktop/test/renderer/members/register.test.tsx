// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { RegisterMemberDialog } from '../../../src/renderer/members/RegisterMemberDialog';
import { en, member, must } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { cleanup, click, expectNotStarred, expectStarred, flush, render, setNavigatorLanguage, stubMatchMedia, typeCapped, typeHalfDate, typeInto } from '../helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const fresh = member({ id: 'M9', display_name: 'Dana Levi', phone_e164: '+972521234567', active: false, version: 1 });
const active = member({ id: 'M9', display_name: 'Dana Levi', phone_e164: '+972521234567', active: true, version: 2 });
const problem = (code: string, status = 409) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const BODY = { first_name_en: 'Dana', last_name_en: 'Levi', phone_e164: '+972521234567', client_number: '12345' };

function mount(role: 'manager' | 'receptionist' | 'trainer', handlers: Record<string, Handler> = {}) {
  const onRegistered = vi.fn();
  const onClose = vi.fn();
  const call = installApi({ registerMember: () => fresh, member: () => fresh, ...handlers });
  const host = render(
    <Providers me={en}>
      <RegisterMemberDialog open branchId="b1" role={role} mayActivate={role === 'manager'} onRegistered={onRegistered} onClose={onClose} />
    </Providers>,
  );
  return { host, call, onRegistered, onClose };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const id = (host: ParentNode, tid: string) => host.querySelector<HTMLElement>(`[data-testid="${tid}"]`);
type Over = { firstHe?: string; lastHe?: string; firstEn?: string; lastEn?: string; phone?: string; client?: string };
async function fill(host: HTMLElement, over: Over = {}) {
  if (over.firstHe) await typeInto(id(host, 'register-name-first-he'), over.firstHe);
  if (over.lastHe) await typeInto(id(host, 'register-name-last-he'), over.lastHe);
  await typeInto(id(host, 'register-name-first-en'), over.firstEn ?? ' Dana ');
  await typeInto(id(host, 'register-name-last-en'), over.lastEn ?? ' Levi ');
  await typeInto(id(host, 'register-phone'), over.phone ?? '052-123-4567');
  await typeInto(id(host, 'register-client'), over.client ?? '12345');
}
async function toConfirm(host: HTMLElement) {
  await fill(host);
  await click(id(host, 'register-continue'));
}
const confirm = (host: HTMLElement) => click(id(host, 'register-confirm'));
const text = (host: HTMLElement) => host.textContent ?? '';

describe('RegisterMemberDialog', () => {
  it('continue with an unreadable phone or a three-digit client number marks the fields and stays on the form; a blank name is no error (D466)', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-client'), '123');
    await typeInto(id(host, 'register-phone'), 'abc');
    await click(id(host, 'register-continue'));
    expect(id(host, 'register-confirm')).toBeNull();
    expect(host.querySelectorAll('[aria-invalid="true"]').length).toBe(2);
    expect(text(host)).not.toContain('Enter a name in Hebrew or in English.');
  });

  it('stars the phone and the client number, not the email or the name (D503)', async () => {
    const { host } = mount('manager');
    expectStarred(id(host, 'register-phone'));
    expectStarred(id(host, 'register-client'));
    for (const part of ['first-he', 'last-he', 'first-en', 'last-en']) expectNotStarred(id(host, `register-name-${part}`));
    await click(id(host, 'register-more') && id(host, 'register-more')!.querySelector('summary'));
    expectNotStarred(id(host, 'register-email'));
  });

  it('a receptionist registers with phone and client number only', async () => {
    const { host, call } = mount('receptionist');
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '12345');
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')[0]![2]).toEqual({ phone_e164: '+972521234567', client_number: '12345' });
  });

  it('the more-details group sends gender, birth date and email', async () => {
    const { host, call } = mount('manager');
    await fill(host);
    expect(text(host)).toContain('More details (optional)');
    await click(id(host, 'register-gender-female'));
    await typeInto(id(host, 'register-birth-date'), '2000-06-15');
    await typeInto(id(host, 'register-email'), ' dana@example.com ');
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')[0]![2]).toEqual({ ...BODY, gender: 'female', birth_date: '2000-06-15', email: 'dana@example.com' });
  });

  it('the more-details group starts closed, stays open when its fields are emptied again, and follows the own toggle (#164)', async () => {
    const { host } = mount('manager');
    const more = () => id(host, 'register-more') as HTMLDetailsElement;
    expect(more().open).toBe(false);
    act(() => {
      more().open = true;
      more().dispatchEvent(new Event('toggle'));
    });
    await flush();
    await typeInto(id(host, 'register-email'), 'dana@example.com');
    await typeInto(id(host, 'register-email'), '');
    expect(more().open).toBe(true);
    // the person's own close is kept
    act(() => {
      more().open = false;
      more().dispatchEvent(new Event('toggle'));
    });
    await flush();
    expect(more().open).toBe(false);
  });

  it('a validation error opens the closed more-details group (#164)', async () => {
    const { host } = mount('manager');
    await fill(host);
    await typeInto(id(host, 'register-email'), 'not-an-email');
    const more = id(host, 'register-more') as HTMLDetailsElement;
    act(() => {
      more.open = false;
      more.dispatchEvent(new Event('toggle'));
    });
    await flush();
    expect(more.open).toBe(false);
    await click(id(host, 'register-continue'));
    expect(more.open).toBe(true);
  });

  it('Continue reopens the group the person closed while its error still stands (#164)', async () => {
    const { host } = mount('manager');
    await fill(host);
    await typeInto(id(host, 'register-email'), 'not-an-email');
    await click(id(host, 'register-continue'));
    const more = id(host, 'register-more') as HTMLDetailsElement;
    expect(more.open).toBe(true);
    act(() => {
      more.open = false;
      more.dispatchEvent(new Event('toggle'));
    });
    await flush();
    expect(more.open).toBe(false);
    // The error did not change, so nothing but the refusal itself can show the person where it is.
    await click(id(host, 'register-continue'));
    expect(more.open).toBe(true);
  });

  it('a bad email or a birth date in the future is marked and nothing moves on', async () => {
    const { host } = mount('manager');
    await fill(host);
    await typeInto(id(host, 'register-birth-date'), '2999-01-01');
    await typeInto(id(host, 'register-email'), 'not-an-email');
    await click(id(host, 'register-continue'));
    expect(id(host, 'register-confirm')).toBeNull();
    expect(text(host)).toContain('The birth date must be in the past.');
    expect(text(host)).toContain('The email address is not valid.');
  });

  it('an incomplete birth date in the register dialog blocks the registration', async () => {
    const { host, call } = mount('manager');
    await fill(host);
    await typeHalfDate(id(host, 'register-birth-date'));
    expect(text(host)).toContain('The birth date must be in the past.');
    await click(id(host, 'register-continue'));
    expect(id(host, 'register-confirm')).toBeNull();
    expect(text(host)).toContain('The birth date must be in the past.');
    expect(calls(call, 'registerMember')).toHaveLength(0);
  });

  it('the register dialog has no names hint (names are optional)', async () => {
    const { host } = mount('manager');
    expect(text(host)).not.toContain('Fill in at least one of the two.');
  });

  it('a nameless registration confirms with the fallback, not an empty name', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '12345');
    await click(id(host, 'register-continue'));
    expect(text(host)).toContain('No name yet (');
  });

  it('sends the four parts', async () => {
    const { host, call } = mount('manager');
    await fill(host, { firstHe: ' אנה מריה ', lastHe: ' כהן ' });
    await click(id(host, 'register-continue'));
    expect(text(host)).toContain('Dana Levi');
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')[0]![2]).toEqual({ ...BODY, first_name_he: 'אנה מריה', last_name_he: 'כהן' });
    expect(calls(call, 'registerMember')[0]![2]).not.toHaveProperty('name_he');
    expect(calls(call, 'registerMember')[0]![2]).not.toHaveProperty('name_en');
  });

  it('a first name alone shows the last-name error and sends nothing', async () => {
    const { host, call } = mount('manager');
    await fill(host, { firstHe: 'דנה', firstEn: '', lastEn: '' });
    await click(id(host, 'register-continue'));
    expect(text(host)).toContain('Enter a last name.');
    expect(id(host, 'register-name-last-he')!.closest('.field')!.textContent).toContain('Enter a last name.');
    expect(id(host, 'register-name-first-he')!.closest('.field')!.textContent).not.toContain('Enter a');
    expect(id(host, 'register-confirm')).toBeNull();
    expect(calls(call, 'registerMember')).toHaveLength(0);
  });

  it('shows the Hebrew-letters error under the part that has the wrong letters', async () => {
    const { host, call } = mount('manager');
    await fill(host, { firstHe: 'Dana', lastHe: 'לוי', firstEn: '', lastEn: '' });
    await click(id(host, 'register-continue'));
    expect(id(host, 'register-name-first-he')!.closest('.field')!.textContent).toContain('The Hebrew name must be in Hebrew letters.');
    expect(id(host, 'register-confirm')).toBeNull();
    expect(calls(call, 'registerMember')).toHaveLength(0);
  });

  it('the confirmation text shows the phone in the national form inside one pair of direction marks', async () => {
    const { host } = mount('manager');
    await toConfirm(host);
    const summary = must(host.querySelector('.st-summary p'), 'summary').textContent ?? '';
    expect(summary).toContain('⁦052-123-4567⁩');
    expect(summary.split('⁦').length - 1).toBe(1);
    expect(summary.split('⁩').length - 1).toBe(1);
  });

  it('a pasted client number with a dash keeps its five digits', async () => {
    const { host } = mount('manager');
    await typeCapped(id(host, 'register-client'), '12-345');
    expect((id(host, 'register-client') as HTMLInputElement).value).toBe('12345');
  });

  it('confirm sends the trimmed name, the E164 phone and the client number, and one call goes without activate now', async () => {
    const { host, call, onRegistered } = mount('manager');
    await toConfirm(host);
    expect(text(host)).toContain('client number 12345');
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')).toHaveLength(1);
    expect(calls(call, 'registerMember')[0]!.slice(0, 4)).toEqual(['registerMember', 'b1', BODY, 'manager']);
    expect(calls(call, 'setMemberActivity')).toHaveLength(0);
    expect(onRegistered).toHaveBeenCalledWith(fresh);
  });

  it('there is no form-of-address choice and the body never carries form_of_address (D464)', async () => {
    const { host, call } = mount('manager');
    await fill(host);
    expect(host.querySelector('[data-form]')).toBeNull();
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')[0]![2]).not.toHaveProperty('form_of_address');
  });

  it('activate now sends register, then activity with the answered version and the fixed reason', async () => {
    const { host, call, onRegistered } = mount('manager', { setMemberActivity: () => active, member: () => active });
    await fill(host);
    expect((id(host, 'register-activate') as HTMLInputElement).checked).toBe(false);
    await click(id(host, 'register-activate'));
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')).toHaveLength(1);
    const act = calls(call, 'setMemberActivity');
    expect(act).toHaveLength(1);
    expect(act[0]!.slice(0, 4)).toEqual(['setMemberActivity', 'b1', 'M9', { active: true, expected_version: 1, reason: 'Activated at registration' }]);
    expect(onRegistered).toHaveBeenCalledWith(active);
  });

  it('a refused activation shows activationFailed, and open member calls onRegistered', async () => {
    const { host, call, onRegistered } = mount('manager', { setMemberActivity: () => problem('FORBIDDEN', 403) });
    await fill(host);
    await click(id(host, 'register-activate'));
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(text(host)).toContain('The registration is saved, but the membership is not active.');
    expect(onRegistered).not.toHaveBeenCalled();
    await click(id(host, 'register-open-member'));
    await flush();
    expect(onRegistered).toHaveBeenCalledTimes(1);
    expect(calls(call, 'registerMember')).toHaveLength(1);
  });

  it('a conflict on activation re-reads the member and the retry sends the new version', async () => {
    let n = 0;
    const { host, call } = mount('manager', {
      setMemberActivity: () => (++n === 1 ? problem('VERSION_CONFLICT') : { ...active }),
      member: () => ({ ...fresh, version: 4 }) as Member,
    });
    await fill(host);
    await click(id(host, 'register-activate'));
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'member')).toHaveLength(1);
    await click(id(host, 'register-retry'));
    await flush();
    const act = calls(call, 'setMemberActivity');
    expect(act.map((c) => (c[3] as { expected_version: number }).expected_version)).toEqual([1, 4]);
    expect((act[0]![5] as { idempotencyKey: string }).idempotencyKey).not.toBe((act[1]![5] as { idempotencyKey: string }).idempotencyKey);
    expect(calls(call, 'registerMember')).toHaveLength(1);
  });

  it('a Retry while the member is read again after the conflict sends nothing; after the read it sends the new version', async () => {
    let n = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { host, call } = mount('manager', {
      setMemberActivity: () => (++n === 1 ? problem('VERSION_CONFLICT') : { ...active }),
      member: async () => {
        await gate;
        return { ...fresh, version: 4 } as Member;
      },
    });
    await fill(host);
    await click(id(host, 'register-activate'));
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(id(host, 'register-retry')).toBeNull();
    await click(id(host, 'register-confirm'));
    expect(calls(call, 'setMemberActivity')).toHaveLength(1);
    await act(async () => release());
    await flush();
    await click(id(host, 'register-retry'));
    await flush();
    expect(calls(call, 'setMemberActivity').map((c) => (c[3] as { expected_version: number }).expected_version)).toEqual([1, 4]);
  });

  it('a Retry after the re-read failed sends no write and reads again; once a read succeeds Retry sends the new version', async () => {
    let reads = 0;
    const { host, call } = mount('manager', {
      setMemberActivity: (_b: unknown, _m: unknown, body: unknown) =>
        (body as { expected_version: number }).expected_version === 1 ? problem('VERSION_CONFLICT') : { ...active },
      member: () => (++reads < 3 ? problem('INTERNAL', 500) : ({ ...fresh, version: 4 } as Member)),
    });
    await fill(host);
    await click(id(host, 'register-activate'));
    await click(id(host, 'register-continue'));
    await confirm(host);
    await flush();
    expect(calls(call, 'member')).toHaveLength(1);
    const retry = id(host, 'register-retry') as HTMLButtonElement;
    expect(retry.disabled).toBe(false);
    await click(retry);
    await flush();
    expect(calls(call, 'setMemberActivity')).toHaveLength(1);
    expect(calls(call, 'member')).toHaveLength(2);
    await click(id(host, 'register-retry'));
    await flush();
    expect(calls(call, 'setMemberActivity')).toHaveLength(1);
    expect(calls(call, 'member')).toHaveLength(3);
    await click(id(host, 'register-retry'));
    await flush();
    expect(calls(call, 'setMemberActivity').map((c) => (c[3] as { expected_version: number }).expected_version)).toEqual([1, 4]);
  });

  it('PHONE_ALREADY_REGISTERED goes back with the error; open existing lists by the normalised phone and opens the hit', async () => {
    const { host, call, onRegistered } = mount('manager', {
      registerMember: () => problem('PHONE_ALREADY_REGISTERED'),
      members: () => ({ data: [fresh], next_cursor: null }),
    });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(id(host, 'register-confirm')).toBeNull();
    await click(id(host, 'register-open-existing'));
    await flush();
    expect(calls(call, 'members')[0]).toEqual(['members', 'b1', 'manager', { phone_e164: '+972521234567' }]);
    expect(onRegistered).toHaveBeenCalledWith(fresh);
  });

  it('PHONE_IS_STAFF returns to the form and shows errors.PHONE_IS_STAFF under the phone', async () => {
    const { host, onRegistered } = mount('receptionist', { registerMember: () => problem('PHONE_IS_STAFF') });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(id(host, 'register-confirm')).toBeNull();
    expect(id(host, 'register-continue')).not.toBeNull();
    expect((id(host, 'register-phone') as HTMLInputElement).value).toBe('052-123-4567');
    expect(id(host, 'register-phone')!.getAttribute('aria-invalid')).toBe('true');
    expect(text(host)).toContain("This number belongs to a staff member. A number can be a client's or a staff member's, not both.");
    expect(id(host, 'register-open-existing')).toBeNull();
    expect(onRegistered).not.toHaveBeenCalled();
  });

  it('a lookup that answers after the phone was edited opens nothing', async () => {
    let answer: (v: unknown) => void = () => {};
    const { host, onRegistered } = mount('manager', {
      registerMember: () => problem('PHONE_ALREADY_REGISTERED'),
      members: () => new Promise((r) => (answer = r)),
    });
    await toConfirm(host);
    await confirm(host);
    await flush();
    await click(id(host, 'register-open-existing'));
    await typeInto(id(host, 'register-phone'), '052-765-4321');
    answer({ data: [fresh], next_cursor: null });
    await flush();
    expect(onRegistered).not.toHaveBeenCalled();
    expect(id(host, 'register-name-first-en')).not.toBeNull();
  });

  it('open existing with no hit shows existingNotFound', async () => {
    const { host, onRegistered } = mount('trainer', {
      registerMember: () => problem('PHONE_ALREADY_REGISTERED'),
      members: () => ({ data: [], next_cursor: null }),
    });
    await toConfirm(host);
    await confirm(host);
    await flush();
    await click(id(host, 'register-open-existing'));
    await flush();
    expect(text(host)).toContain('We could not find that member in this branch.');
    expect(onRegistered).not.toHaveBeenCalled();
  });

  it('a taken client number goes back to the form and marks the client number', async () => {
    const { host } = mount('manager', { registerMember: () => problem('CLIENT_NUMBER_TAKEN') });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(id(host, 'register-client')!.getAttribute('aria-invalid')).toBe('true');
    expect(id(host, 'register-phone')!.getAttribute('aria-invalid')).toBeNull();
  });

  it('two presses send one call', async () => {
    let release: (m: Member) => void = () => {};
    const { host, call } = mount('manager', { registerMember: () => new Promise<Member>((r) => (release = r)) });
    await toConfirm(host);
    const button = must(id(host, 'register-confirm'), 'confirm');
    await click(button);
    await click(button);
    expect(calls(call, 'registerMember')).toHaveLength(1);
    release(fresh);
    await flush();
  });

  it('while the follow-up read runs, back and confirm do nothing and the page opens once', async () => {
    let release: (m: Member) => void = () => {};
    const { host, call, onRegistered } = mount('manager', { member: () => new Promise<Member>((r) => (release = r)) });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')).toHaveLength(1);
    const back = must([...host.querySelectorAll('button')].find((b) => b.textContent === 'Back'), 'back');
    expect(back.disabled).toBe(true);
    await click(back);
    expect(id(host, 'register-name-first-en')).toBeNull();
    await confirm(host);
    release(fresh);
    await flush();
    expect(calls(call, 'registerMember')).toHaveLength(1);
    expect(calls(call, 'setMemberActivity')).toHaveLength(0);
    expect(onRegistered).toHaveBeenCalledTimes(1);
  });

  it('a receptionist sees the starts-inactive note and no switch', async () => {
    const { host } = mount('receptionist');
    expect(id(host, 'register-activate')).toBeNull();
    expect(id(host, 'register-starts-inactive')!.textContent).toContain('The membership starts inactive.');
  });

  it('a registration answered restored true opens the card and tells the earlier card is back (D500)', async () => {
    const { host, call, onRegistered } = mount('receptionist', { registerMember: () => ({ ...fresh, restored: true }) });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(calls(call, 'registerMember')).toHaveLength(1);
    expect(onRegistered).toHaveBeenCalledWith(fresh);
    expect(document.body.textContent).toContain("This number's earlier client card is back. It stays inactive until a manager turns it on.");
    expect(document.body.textContent).not.toContain('Registration saved');
  });

  it('a registration answered restored false says only that the registration is saved', async () => {
    const { host } = mount('receptionist', { registerMember: () => ({ ...fresh, restored: false }) });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(document.body.textContent).toContain('Registration saved');
    expect(document.body.textContent).not.toContain('earlier client card is back');
  });

  it('when the new member cannot be read (a trainer), the dialog closes with the feedback and opens nothing', async () => {
    const { host, onRegistered, onClose } = mount('trainer', { member: () => problem('NOT_FOUND', 404) });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(onRegistered).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(document.body.textContent).toContain('Registration saved');
  });
});

// #213: a press that finds an error brings the first field in error, in screen order, into view and focuses it. The window's
// body scrolls at the app's smallest size (1024 x 640, main/window.ts), and the person has just pressed the button at the
// bottom. jsdom has no layout, so the test checks the focus (which is what scrolls a field into view in a browser).
describe('RegisterMemberDialog reveals the first field in error (#213)', () => {
  const focused = () => document.activeElement;
  // jsdom has no showModal, and it will not focus anything inside a dialog that is not open.
  beforeEach(() => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
  });
  const HE = { first: 'דנה', last: 'לוי' };
  /** The person is at the bottom of the window with the focus on Continue. */
  const pressContinue = async (host: HTMLElement) => {
    id(host, 'register-continue')!.focus();
    await click(id(host, 'register-continue'));
  };

  it('a Hebrew first name missing, with the focus at the bottom, moves the focus up to it (Review Focus 1)', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-name-last-he'), HE.last);
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '12345');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-name-first-he'));
  });

  it.each([
    ['the Hebrew last name', 'register-name-last-he', (host: HTMLElement) => typeInto(id(host, 'register-name-first-he'), HE.first)],
    ['the English first name', 'register-name-first-en', (host: HTMLElement) => typeInto(id(host, 'register-name-last-en'), 'Levi')],
    ['the English last name', 'register-name-last-en', (host: HTMLElement) => typeInto(id(host, 'register-name-first-en'), 'Dana')],
  ])('%s alone in error gets the focus', async (_n, tid, wrong) => {
    const { host } = mount('manager');
    await wrong(host);
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '12345');
    await pressContinue(host);
    expect(focused()).toBe(id(host, tid));
  });

  it('the phone alone, the client number alone', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-client'), '12345');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-phone'));
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '123');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-client'));
  });

  it('a wrong birth date opens the closed group and takes the focus; so does a wrong email', async () => {
    const { host } = mount('manager');
    await fill(host);
    await typeInto(id(host, 'register-birth-date'), '2999-01-01');
    await pressContinue(host);
    expect((id(host, 'register-more') as HTMLDetailsElement).open).toBe(true);
    expect(focused()).toBe(id(host, 'register-birth-date'));
    await typeInto(id(host, 'register-birth-date'), '');
    await typeInto(id(host, 'register-email'), 'not-an-email');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-email'));
  });

  it('two fields in error: the first on screen wins, a name part before the email, the birth date before the email (Review Focus 2)', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-name-first-en'), 'Dana');
    await typeInto(id(host, 'register-phone'), '052-123-4567');
    await typeInto(id(host, 'register-client'), '12345');
    await typeInto(id(host, 'register-email'), 'not-an-email');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-name-last-en'));
    await typeInto(id(host, 'register-name-last-en'), 'Levi');
    await typeInto(id(host, 'register-birth-date'), '2999-01-01');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-birth-date'));
  });

  it('a second Continue with the same error reveals again (Review Focus 3)', async () => {
    const { host } = mount('manager');
    await typeInto(id(host, 'register-client'), '12345');
    await pressContinue(host);
    expect(focused()).toBe(id(host, 'register-phone'));
    id(host, 'register-continue')!.focus();
    expect(focused()).not.toBe(id(host, 'register-phone'));
    await click(id(host, 'register-continue'));
    expect(focused()).toBe(id(host, 'register-phone'));
  });

  it.each([
    ['CLIENT_NUMBER_TAKEN', 'register-client'],
    ['CLIENT_NUMBER_INVALID', 'register-client'],
    ['PHONE_INVALID', 'register-phone'],
    ['PHONE_IS_STAFF', 'register-phone'],
  ])('a refused registration (%s) after Confirm returns to the form and focuses the field (Review Focus 4)', async (code, tid) => {
    const { host } = mount('manager', { registerMember: () => problem(code) });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(id(host, 'register-confirm')).toBeNull();
    expect(focused()).toBe(id(host, tid));
  });

  it('a second refusal with the same code focuses the field again (Review Focus 3)', async () => {
    const { host } = mount('manager', { registerMember: () => problem('CLIENT_NUMBER_TAKEN') });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(focused()).toBe(id(host, 'register-client'));
    await click(id(host, 'register-continue'));
    id(host, 'register-confirm')!.focus();
    await confirm(host);
    await flush();
    expect(focused()).toBe(id(host, 'register-client'));
  });

  it('a banner-only refusal (PHONE_ALREADY_REGISTERED) focuses Open existing, which brings it into view; no field takes the focus', async () => {
    const { host } = mount('manager', { registerMember: () => problem('PHONE_ALREADY_REGISTERED') });
    await toConfirm(host);
    id(host, 'register-confirm')!.focus();
    await confirm(host);
    await flush();
    // The Confirm button that held the focus is gone; the keyboard lands on Open existing.
    expect(id(host, 'register-confirm')).toBeNull();
    expect(focused()).toBe(id(host, 'register-open-existing'));
    expect(focused()).not.toBeInstanceOf(HTMLInputElement);
  });

  /** Activate now is on, the registration is saved and the activation is refused; the focus was on Confirm. */
  const refusedActivation = async () => {
    const m = mount('manager', { setMemberActivity: () => problem('FORBIDDEN', 403) });
    await fill(m.host);
    await click(id(m.host, 'register-activate'));
    await click(id(m.host, 'register-continue'));
    id(m.host, 'register-confirm')!.focus();
    await confirm(m.host);
    await flush();
    return m;
  };

  it('a refused activation after a saved registration focuses Retry, which brings the failed state into view', async () => {
    const { host } = await refusedActivation();
    // The Confirm button that held the focus is gone; the keyboard lands on Retry, not on the document body.
    expect(id(host, 'register-confirm')).toBeNull();
    expect(focused()).toBe(id(host, 'register-retry'));
  });

  it('a second refusal after pressing Retry focuses Retry again', async () => {
    const { host, call } = await refusedActivation();
    id(host, 'register-open-member')!.focus();
    expect(focused()).not.toBe(id(host, 'register-retry'));
    await click(id(host, 'register-retry'));
    await flush();
    expect(calls(call, 'setMemberActivity')).toHaveLength(2);
    expect(focused()).toBe(id(host, 'register-retry'));
  });

  it('a registration with no activation never focuses Retry', async () => {
    const { host } = mount('manager', { registerMember: () => problem('PHONE_ALREADY_REGISTERED') });
    await toConfirm(host);
    await confirm(host);
    await flush();
    expect(id(host, 'register-retry')).toBeNull();
    expect(focused()).toBe(id(host, 'register-open-existing'));
  });

  it('opening, typing, a clean Continue and Back from the confirmation focus no field (Review Focus 5)', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const { host } = mount('manager');
    await fill(host);
    await typeInto(id(host, 'register-client'), '123');
    await typeInto(id(host, 'register-client'), '12345');
    await click(id(host, 'register-continue'));
    expect(id(host, 'register-confirm')).not.toBeNull();
    await click([...host.querySelectorAll('button')].find((b) => b.textContent === 'Back'));
    expect(id(host, 'register-continue')).not.toBeNull();
    expect(focus.mock.contexts.filter((el) => el instanceof HTMLInputElement)).toEqual([]);
  });
});
