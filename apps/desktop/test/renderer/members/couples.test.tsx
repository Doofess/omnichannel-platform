import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';

// Couples: link a partner, answer or withdraw a request, unlink (plan 21, D224; the phone's LinkPartner, CoupleRequestRow, UnlinkSheet).
beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Role = 'manager' | 'receptionist' | 'consultant' | 'trainer';

const request = {
  id: 'R1',
  other_member_id: 'M4',
  other_display_name: 'Yossi Bar',
  other_form_of_address: null,
  this_answer: null,
  other_answer: 'confirm',
  expires_at: '2026-10-30T08:00:00Z',
  version: 2,
};

function mount(role: Role, over: Partial<Member> = {}, handlers: Record<string, Handler> = {}) {
  const call = installApi({
    members: () => ({
      data: [
        member({ id: 'M1' }),
        member({ id: 'M3', display_name: 'Dalia Linked', couple_id: 'c9' }),
        member({ id: 'M4', display_name: 'Dani Free' }),
        member({ id: 'M5', display_name: 'Dov Inactive', active: false, bookable: false }),
      ],
      next_cursor: null,
    }),
    member: () => member({ id: 'M1', ...over }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    couple: () => ({ id: 'c1', version: 7 }),
    createCoupleRequest: () => ({ id: 'R2' }),
    withdrawCoupleRequest: () => ({ id: 'R1' }),
    deskAnswerCoupleRequest: () => ({ id: 'R1' }),
    unlinkCouple: () => ({ id: 'c1' }),
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} ownStaffId="S1" selectedId="M1" />
    </Providers>,
  );
  return { host, call };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const partnerSection = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-testid="section-partner"]'), 'partner section');

async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function search(d: ParentNode, text: string) {
  await typeInto(must(d.querySelector<HTMLInputElement>('[role="combobox"]'), 'member search'), text);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 320));
  });
  await flush();
}
const option = (d: ParentNode, name: string) =>
  must([...d.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(name)), `option ${name}`);

describe('link a partner', () => {
  async function openLink(host: ParentNode) {
    await flush();
    await press(partnerSection(host), 'Link as a couple');
    await flush();
    return dlg(host, 'Link as a couple');
  }

  it('link partner refuses the member themself and an already-linked member', async () => {
    const { host, call } = mount('consultant');
    const d = await openLink(host);
    await search(d, 'da');
    // Only this trainer's members are listed.
    expect(calls(call, 'members').at(-1)![3]).toMatchObject({ assigned_trainer_id: 'S1', search: 'da' });
    expect(option(d, 'Dana Levi').getAttribute('aria-disabled')).toBe('true');
    expect(option(d, 'Dana Levi').textContent).toContain('This member');
    expect(option(d, 'Dalia Linked').getAttribute('aria-disabled')).toBe('true');
    expect(option(d, 'Dalia Linked').textContent).toContain('Already linked');
    expect(option(d, 'Dov Inactive').getAttribute('aria-disabled')).toBe('true');
    await click(option(d, 'Dana Levi'));
    await click(option(d, 'Dalia Linked'));
    expect(d.textContent).not.toContain('Link as a couple: ');
    expect(buttonByText(d, 'Send link request')?.disabled).toBe(true);
    expect(calls(call, 'createCoupleRequest')).toHaveLength(0);
  });

  it('a free member is picked, the summary names both, and the request is sent once with the summary window after', async () => {
    const { host, call } = mount('manager');
    const d = await openLink(host);
    await search(d, 'da');
    await click(option(d, 'Dani Free'));
    expect(d.textContent).toContain('Link as a couple: Dana Levi + Dani Free');
    expect(d.textContent).toContain('Both partners must confirm in the app or at reception within 7 days.');
    const before = calls(call, 'member').length;
    await press(d, 'Send link request');
    await flush();
    expect(calls(call, 'createCoupleRequest')[0]!.slice(0, 4)).toEqual(['createCoupleRequest', 'b1', { member_ids: ['M1', 'M4'] }, 'manager']);
    expect(dialogOf(host, 'Link as a couple')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    const f = dlg(host, 'Link request sent');
    expect(f.textContent).toContain('Both partners must confirm');
  });

  it('a receptionist and a trainer are not offered the link', async () => {
    for (const role of ['receptionist', 'trainer'] as const) {
      const { host } = mount(role);
      await flush();
      expect(partnerSection(host).textContent).not.toContain('Link as a couple');
      cleanup();
    }
  });
});

describe('a pending request', () => {
  const pending = { open_couple_request: request } as Partial<Member>;

  it('a pending request row shows Withdraw to a consultant and the desk answer to a receptionist', async () => {
    const c = mount('consultant', pending);
    await flush();
    expect(buttonByText(partnerSection(c.host), 'Withdraw request')).not.toBeNull();
    expect(buttonByText(partnerSection(c.host), 'Confirm at reception: Dana Levi')).toBeNull();
    cleanup();
    const r = mount('receptionist', pending);
    await flush();
    expect(buttonByText(partnerSection(r.host), 'Withdraw request')).toBeNull();
    // Only the side that has not answered.
    expect(buttonByText(partnerSection(r.host), 'Confirm at reception: Dana Levi')).not.toBeNull();
    expect(buttonByText(partnerSection(r.host), 'Decline at reception: Dana Levi')).not.toBeNull();
    expect(buttonByText(partnerSection(r.host), 'Confirm at reception: Yossi Bar')).toBeNull();
    cleanup();
    const t = mount('trainer', pending);
    await flush();
    expect(buttonByText(partnerSection(t.host), 'Withdraw request')).toBeNull();
    expect(buttonByText(partnerSection(t.host), 'Confirm at reception: Dana Levi')).toBeNull();
    cleanup();
    const m = mount('manager', pending);
    await flush();
    expect(buttonByText(partnerSection(m.host), 'Withdraw request')).not.toBeNull();
    expect(buttonByText(partnerSection(m.host), 'Confirm at reception: Dana Levi')).not.toBeNull();
  });

  it('withdraw asks first, sends the request version, then shows the summary window and reloads', async () => {
    const { host, call } = mount('consultant', pending);
    await flush();
    await press(partnerSection(host), 'Withdraw request');
    await flush();
    const d = dlg(host, 'Withdraw request');
    expect(calls(call, 'withdrawCoupleRequest')).toHaveLength(0);
    const before = calls(call, 'member').length;
    await press(d, 'Withdraw request');
    await flush();
    expect(calls(call, 'withdrawCoupleRequest')[0]!.slice(0, 5)).toEqual(['withdrawCoupleRequest', 'b1', 'R1', { expected_version: 2 }, 'consultant']);
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    dlg(host, 'Request withdrawn');
  });

  it('a desk answer sends the member and the answer, then the summary window', async () => {
    const { host, call } = mount('receptionist', pending);
    await flush();
    await press(partnerSection(host), 'Decline at reception: Dana Levi');
    await flush();
    const d = dlg(host, 'Decline at reception: Dana Levi');
    await press(d, 'Decline at reception: Dana Levi');
    await flush();
    expect(calls(call, 'deskAnswerCoupleRequest')[0]!.slice(0, 5)).toEqual([
      'deskAnswerCoupleRequest',
      'b1',
      'R1',
      { member_id: 'M1', answer: 'decline' },
      'receptionist',
    ]);
    dlg(host, 'Answer recorded');
  });

  it('a VERSION_CONFLICT on withdraw reloads and keeps the question open', async () => {
    const { host, call } = mount('manager', pending, {
      withdrawCoupleRequest: () => ({ ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }),
    });
    await flush();
    await press(partnerSection(host), 'Withdraw request');
    await flush();
    const d = dlg(host, 'Withdraw request');
    const before = calls(call, 'member').length;
    await press(d, 'Withdraw request');
    await flush();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(d.isConnected).toBe(true);
  });
});

describe('unlink', () => {
  const coupled = { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } } as Partial<Member>;
  async function openUnlink(host: ParentNode) {
    await flush();
    await press(partnerSection(host), 'Unlink partner');
    await flush();
    return dlg(host, 'Unlink partner');
  }

  it('unlink needs the reason the phone asks for', async () => {
    const { host, call } = mount('manager', coupled);
    const d = await openUnlink(host);
    expect(d.textContent).toContain('Partner: Eli');
    await press(d, 'Confirm unlinking');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'unlinkCouple')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), 'ended');
    const before = calls(call, 'member').length;
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(call, 'couple')[0]!.slice(0, 3)).toEqual(['couple', 'b1', 'c1']);
    expect(calls(call, 'unlinkCouple')[0]!.slice(0, 5)).toEqual(['unlinkCouple', 'b1', 'c1', { reason: 'ended', expected_version: 7 }, 'manager']);
    expect(dialogOf(host, 'Unlink partner')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    dlg(host, 'Couple link removed');
  });

  it('a refusal (future couples sessions) keeps the dialog open with its reason', async () => {
    const { host } = mount('consultant', coupled, {
      unlinkCouple: () => ({ ok: false, problem: { status: 409, code: 'COUPLE_HAS_FUTURE_SESSIONS', fieldErrors: [] } }),
    });
    const d = await openUnlink(host);
    await typeArea(d.querySelector('textarea'), 'ended');
    await press(d, 'Confirm unlinking');
    await flush();
    expect(d.isConnected).toBe(true);
    expect(d.querySelector('textarea')?.value).toBe('ended');
  });

  it('a VERSION_CONFLICT rereads the couple and the member, and the next press sends the new couple version', async () => {
    let n = 0;
    let version = 7;
    const { host, call } = mount('manager', coupled, {
      couple: () => ({ id: 'c1', version }),
      unlinkCouple: () => {
        n += 1;
        if (n === 1) {
          version = 8;
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { id: 'c1' };
      },
    });
    const d = await openUnlink(host);
    await typeArea(d.querySelector('textarea'), 'ended');
    await press(d, 'Confirm unlinking');
    await flush();
    expect(d.isConnected).toBe(true);
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(call, 'unlinkCouple')[1]![3]).toMatchObject({ expected_version: 8 });
  });

  it('no unlink for a receptionist', async () => {
    const { host } = mount('receptionist', coupled);
    await flush();
    expect(partnerSection(host).textContent).not.toContain('Unlink partner');
  });
});
