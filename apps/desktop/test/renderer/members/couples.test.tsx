import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, PriceEntry } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, expectStarred, render, stubMatchMedia, typeInto } from '../helpers';

// Couples: link a partner directly, link inside a couples sale, unlink (plan 33, D315, D316, D323; the phone's LinkPartner and UnlinkSheet).
beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Role = 'manager' | 'receptionist' | 'consultant' | 'trainer';

const prices: PriceEntry[] = [
  { price_id: 'personal-price', kind: 'personal', size: 12, level: 2, price_minor: 210000, version: 1 },
  { price_id: 'couples-price', kind: 'couples', size: 6, level: 1, price_minor: 162000, version: 1 },
];

/** The permissions /me gives the acting role (`members.couples`, `packages.sell`): the consultant and the manager family have both. */
function mount(role: Role, over: Partial<Member> = {}, handlers: Record<string, Handler> = {}, perms?: { mayCouples: boolean; maySell: boolean }) {
  const family = role === 'consultant' || role === 'manager';
  const { mayCouples, maySell } = perms ?? { mayCouples: family, maySell: family };
  const call = installApi({
    members: () => ({
      data: [
        member({ id: 'M1' }),
        member({ id: 'M3', display_name: 'Dalia Linked', couple_id: 'c9' }),
        member({ id: 'M4', display_name: 'Dani Free', version: 5 }),
        member({ id: 'M5', display_name: 'Dov Inactive', active: false, bookable: false }),
        member({ id: 'M6', display_name: 'Dori Expired', active: true, bookable: false }),
      ],
      next_cursor: null,
    }),
    // The partner re-read after a conflict asks for M4 by id.
    member: (_b, id) => (id === 'M4' ? member({ id: 'M4', display_name: 'Dani Free', version: 5 }) : member({ id: 'M1', ...over })),
    listPackages: () => [],
    priceList: () => ({ prices }),
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    couple: () => ({ id: 'c1', version: 7 }),
    linkCouple: () => ({ id: 'c2' }),
    createPackage: () => ({ package: {}, member: member({ id: 'M1', version: 4 }) }),
    unlinkCouple: () => ({ id: 'c1' }),
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId="S1" selectedId="M1" mayCouples={mayCouples} maySell={maySell} />
    </Providers>,
  );
  return { host, call };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const partnerSection = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-testid="section-partner"]'), 'partner section');
const personalBlock = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-testid="package-block-personal"]'), 'personal block');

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
    return dlg(host, 'Link as a Couple');
  }
  /** Picks Dani Free and presses Link: the confirmation window is then the open "Link as a couple" dialog. */
  async function toConfirm(host: ParentNode) {
    const d = await openLink(host);
    await search(d, 'da');
    await click(option(d, 'Dani Free'));
    await press(d, 'Link');
    await flush();
    return dlg(host, 'Link as a Couple');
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
    expect(buttonByText(d, 'Link')?.disabled).toBe(true);
    expect(calls(call, 'linkCouple')).toHaveLength(0);
  });

  it('pressing Link opens the confirmation window naming both and sends nothing yet', async () => {
    const { host, call } = mount('manager');
    const w = await toConfirm(host);
    expect(w.textContent).toContain('Link as a couple: Dana Levi + Dani Free');
    expect(w.textContent).not.toContain('Both partners must confirm');
    expect(calls(call, 'linkCouple')).toHaveLength(0);
  });

  it('confirming sends both ids and both versions, then the summary window and a reload', async () => {
    const { host, call } = mount('manager');
    const w = await toConfirm(host);
    const before = calls(call, 'member').length;
    await press(w, 'Link');
    await flush();
    expect(calls(call, 'linkCouple')[0]!.slice(0, 4)).toEqual(['linkCouple', 'b1', { member_ids: ['M1', 'M4'], expected_member_versions: [3, 5] }, 'manager']);
    expect(dialogOf(host, 'Link as a Couple')).toBeNull();
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    dlg(host, 'Dana Levi and Dani Free are linked as a couple');
  });

  it('cancelling the window sends nothing', async () => {
    const { host, call } = mount('manager');
    const w = await toConfirm(host);
    await press(w, 'Cancel');
    await flush();
    expect(calls(call, 'linkCouple')).toHaveLength(0);
  });

  it('a VERSION_CONFLICT rereads the partner, and the next Link sends the partner new version', async () => {
    let n = 0;
    let partnerVersion = 5;
    const { host, call } = mount('manager', {}, {
      member: (_b, id) => (id === 'M4' ? member({ id: 'M4', display_name: 'Dani Free', version: partnerVersion }) : member({ id: 'M1' })),
      linkCouple: () => {
        n += 1;
        if (n === 1) {
          partnerVersion = 6;
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { id: 'c2' };
      },
    });
    const w = await toConfirm(host);
    await press(w, 'Link');
    await flush();
    expect(w.isConnected).toBe(true);
    expect(calls(call, 'member').some((c) => c[2] === 'M4')).toBe(true);
    await press(w, 'Link');
    await flush();
    expect(calls(call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M4'], expected_member_versions: [3, 6] });
  });

  it('a switched-on member whose membership has expired is blocked with the inactive reason', async () => {
    const { host } = mount('consultant');
    const d = await openLink(host);
    await search(d, 'do');
    expect(option(d, 'Dori Expired').getAttribute('aria-disabled')).toBe('true');
    expect(option(d, 'Dori Expired').textContent).toContain('Inactive');
  });

  it('MEMBER_ALREADY_LINKED shows in the window and the page reloads', async () => {
    const { host, call } = mount('manager', {}, {
      linkCouple: () => ({ ok: false, problem: { status: 409, code: 'MEMBER_ALREADY_LINKED', fieldErrors: [] } }),
    });
    const w = await toConfirm(host);
    const before = calls(call, 'member').length;
    await press(w, 'Link');
    await flush();
    expect(w.isConnected).toBe(true);
    expect(w.textContent).toContain('This member is already linked to a partner.');
    expect(calls(call, 'member').length).toBeGreaterThan(before);
  });
});

describe('who sees the couples and sale buttons', () => {
  it('a receptionist sees no link or personal add; no request row exists any more', async () => {
    const { host } = mount('receptionist');
    await flush();
    expect(partnerSection(host).textContent).not.toContain('Link as a couple');
    expect(host.querySelector('[data-testid="partner-request"]')).toBeNull();
    expect(personalBlock(host).textContent).not.toContain('Add a package');
    expect(host.textContent).not.toContain('Withdraw request');
    expect(host.textContent).not.toContain('Confirm at reception');
  });

  it('an expired member (switch on) has no Link button', async () => {
    const { host } = mount('consultant', { bookable: false });
    await flush();
    expect(partnerSection(host).textContent).not.toContain('Link as a couple');
  });

  it('a trainer is not offered the link', async () => {
    const { host } = mount('trainer');
    await flush();
    expect(partnerSection(host).textContent).not.toContain('Link as a couple');
  });

  it('the buttons follow the permissions, not the role name (a vice manager)', async () => {
    const { host } = mount('receptionist', {}, {}, { mayCouples: true, maySell: true });
    await flush();
    await press(partnerSection(host), 'Link as a couple');
    await flush();
    dlg(host, 'Link as a Couple');
    cleanup();
    const again = mount('receptionist', {}, {}, { mayCouples: true, maySell: true });
    await flush();
    await press(personalBlock(again.host), 'Add a package');
    await flush();
    const d = dlg(again.host, 'Add a Package');
    expect(buttonByText(d, 'Couples Sessions')).not.toBeNull();
  });

  it('a consultant without packages.sell cannot add a personal package but can link', async () => {
    const { host } = mount('consultant', {}, {}, { mayCouples: true, maySell: false });
    await flush();
    expect(personalBlock(host).textContent).not.toContain('Add a package');
    expect(buttonByText(partnerSection(host), 'Link as a couple')).not.toBeNull();
  });
});

describe('link inside a couples sale', () => {
  async function openSale(host: ParentNode) {
    await flush();
    await press(personalBlock(host), 'Add a package');
    await flush();
    return dlg(host, 'Add a Package');
  }
  async function choosePrice(d: ParentNode, id: string) {
    const select = must(d.querySelector('select'), 'price select');
    await act(async () => {
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  it('an unlinked member with a trainer gets a couples chip and a partner picker narrowed to the trainer', async () => {
    const { host, call } = mount('consultant');
    const d = await openSale(host);
    expect(d.querySelector('[role="combobox"]')).toBeNull();
    await press(d, 'Couples Sessions');
    await search(d, 'da');
    expect(calls(call, 'members').at(-1)![3]).toMatchObject({ assigned_trainer_id: 'S1', search: 'da' });
    expect(option(d, 'Dana Levi').getAttribute('aria-disabled')).toBe('true');
    expect(option(d, 'Dalia Linked').getAttribute('aria-disabled')).toBe('true');
    expect(option(d, 'Dov Inactive').getAttribute('aria-disabled')).toBe('true');
  });

  it('an expired member (switch on) gets no couples chip while unlinked, and an expired candidate is blocked', async () => {
    const a = mount('consultant', { bookable: false });
    const da = await openSale(a.host);
    expect(buttonByText(da, 'Couples Sessions')).toBeNull();
    cleanup();
    const b = mount('consultant', { bookable: false, couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } });
    const db = await openSale(b.host);
    expect(buttonByText(db, 'Couples Sessions')).not.toBeNull();
    cleanup();
    const c = mount('consultant');
    const dc = await openSale(c.host);
    await press(dc, 'Couples Sessions');
    await search(dc, 'do');
    expect(option(dc, 'Dori Expired').getAttribute('aria-disabled')).toBe('true');
  });

  it('no couples chip without a trainer, or without members.couples', async () => {
    const a = mount('consultant', { assigned_trainer: null });
    const da = await openSale(a.host);
    expect(buttonByText(da, 'Couples Sessions')).toBeNull();
    cleanup();
    const b = mount('consultant', {}, {}, { mayCouples: false, maySell: true });
    const db = await openSale(b.host);
    expect(buttonByText(db, 'Couples Sessions')).toBeNull();
  });

  it('a press with no partner shows the line under the picker and sends nothing', async () => {
    const { host, call } = mount('consultant');
    const d = await openSale(host);
    await press(d, 'Couples Sessions');
    await choosePrice(d, 'couples-price');
    expect(d.textContent).not.toContain('Choose a partner.');
    await press(d, 'Add the package');
    expect(d.textContent).toContain('Choose a partner.');
    expect(calls(call, 'createPackage')).toHaveLength(0);
    expect(dialogOf(host, 'Link as a Couple')).toBeNull();
  });

  it('confirming opens the window naming both, then sends the partner and its version', async () => {
    const { host, call } = mount('consultant');
    const d = await openSale(host);
    await press(d, 'Couples Sessions');
    await choosePrice(d, 'couples-price');
    await search(d, 'da');
    await click(option(d, 'Dani Free'));
    await press(d, 'Add the package');
    await flush();
    const w = dlg(host, 'Link as a Couple');
    expect(w.textContent).toContain('Link as a couple: Dana Levi + Dani Free');
    expect(calls(call, 'createPackage')).toHaveLength(0);
    await press(w, 'Link');
    await flush();
    expect(calls(call, 'createPackage')[0]![3]).toMatchObject({
      kind: 'couples',
      price_id: 'couples-price',
      expected_member_version: 3,
      partner_member_id: 'M4',
      expected_partner_version: 5,
    });
    expect(dialogOf(host, 'Link as a Couple')).toBeNull();
    expect(dialogOf(host, 'Add a Package')).toBeNull();
    dlg(host, 'Package added');
  });

  it('a VERSION_CONFLICT rereads the partner, and the next press sends the partner new version', async () => {
    let n = 0;
    let partnerVersion = 5;
    const { host, call } = mount('consultant', {}, {
      member: (_b, id) => (id === 'M4' ? member({ id: 'M4', display_name: 'Dani Free', version: partnerVersion }) : member({ id: 'M1' })),
      createPackage: () => {
        n += 1;
        if (n === 1) {
          partnerVersion = 6;
          return { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
        }
        return { package: {}, member: member({ id: 'M1', version: 4 }) };
      },
    });
    const d = await openSale(host);
    await press(d, 'Couples Sessions');
    await choosePrice(d, 'couples-price');
    await search(d, 'da');
    await click(option(d, 'Dani Free'));
    await press(d, 'Add the package');
    await flush();
    const w = dlg(host, 'Link as a Couple');
    await press(w, 'Link');
    await flush();
    expect(w.isConnected).toBe(true);
    expect(calls(call, 'member').some((c) => c[2] === 'M4')).toBe(true);
    await press(w, 'Link');
    await flush();
    expect(calls(call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M4', expected_partner_version: 6 });
  });

  it('cancelling the window sends nothing and keeps the sale form', async () => {
    const { host, call } = mount('consultant');
    const d = await openSale(host);
    await press(d, 'Couples Sessions');
    await choosePrice(d, 'couples-price');
    await search(d, 'da');
    await click(option(d, 'Dani Free'));
    await press(d, 'Add the package');
    await flush();
    await press(dlg(host, 'Link as a Couple'), 'Cancel');
    await flush();
    expect(calls(call, 'createPackage')).toHaveLength(0);
    expect(dialogOf(host, 'Add a Package')).not.toBeNull();
  });

  it("a linked member's couples sale has no picker and no window", async () => {
    const { host, call } = mount('consultant', { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } });
    const d = await openSale(host);
    await press(d, 'Couples Sessions');
    await choosePrice(d, 'couples-price');
    expect(d.querySelector('[role="combobox"]')).toBeNull();
    await press(d, 'Add the package');
    await flush();
    expect(dialogOf(host, 'Link as a Couple')).toBeNull();
    expect(calls(call, 'createPackage')[0]![3]).not.toHaveProperty('partner_member_id');
  });
});

describe('unlink', () => {
  const coupled = { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } } as Partial<Member>;
  async function openUnlink(host: ParentNode) {
    await flush();
    await press(partnerSection(host), 'Unlink partner');
    await flush();
    return dlg(host, 'Unlink Partner');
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
    expect(dialogOf(host, 'Unlink Partner')).toBeNull();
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

describe('required marks (D503)', () => {
  const searchStar = (d: ParentNode) => d.querySelector('.member-search label .field-required');

  it('the link dialog stars the member search', async () => {
    const { host } = mount('manager');
    await flush();
    await press(partnerSection(host), 'Link as a couple');
    await flush();
    expect(searchStar(dlg(host, 'Link as a Couple'))).not.toBeNull();
  });

  it('the unlink dialog stars the reason', async () => {
    const { host } = mount('manager', { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } } as Partial<Member>);
    await flush();
    await press(partnerSection(host), 'Unlink partner');
    await flush();
    expectStarred(dlg(host, 'Unlink Partner').querySelector('textarea'));
  });

  it('the couples sale stars the partner search', async () => {
    const { host } = mount('consultant');
    await flush();
    await press(personalBlock(host), 'Add a package');
    await flush();
    const d = dlg(host, 'Add a Package');
    await press(d, 'Couples Sessions');
    expect(searchStar(d)).not.toBeNull();
  });
});
