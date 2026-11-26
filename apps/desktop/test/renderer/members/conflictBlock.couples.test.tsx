import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, PriceEntry } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, problem, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';

// After a VERSION_CONFLICT the couples dialogs (sale with a partner, link, unlink) send nothing until a read has supplied a
// newer version of what the write sends; a press meanwhile reads again (issue 78).
beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const prices: PriceEntry[] = [
  { price_id: 'personal-price', kind: 'personal', size: 12, level: 2, price_minor: 210000, version: 1 },
  { price_id: 'couples-price', kind: 'couples', size: 6, level: 1, price_minor: 162000, version: 1 },
];

/** What the reads answer: the versions they carry, or nothing (hangs), or a failure. */
type Reads = { mode: 'ok' | 'hang' | 'fail'; m1: number; m4: number; couple: number };
const failed = { ok: false, problem: { status: 500, code: 'INTERNAL_ERROR', fieldErrors: [] } };
const conflict = () => problem('VERSION_CONFLICT');

function mount(over: Partial<Member> = {}, handlers: Record<string, Handler> = {}) {
  const reads: Reads = { mode: 'ok', m1: 3, m4: 5, couple: 7 };
  const answer = (value: () => unknown) => {
    if (reads.mode === 'hang') return new Promise(() => {});
    if (reads.mode === 'fail') return failed;
    return value();
  };
  const call = installApi({
    members: () => ({
      data: [member({ id: 'M1' }), member({ id: 'M4', display_name: 'Dani Free', version: 5 }), member({ id: 'M5', display_name: 'Gili Other', version: 8 })],
      next_cursor: null,
    }),
    member: (_b, id) =>
      answer(() => {
        if (id === 'M4') return member({ id: 'M4', display_name: 'Dani Free', version: reads.m4 });
        if (id === 'M5') return member({ id: 'M5', display_name: 'Gili Other', version: 8 });
        return member({ id: 'M1', version: reads.m1, ...over });
      }),
    listPackages: () => [],
    priceList: () => ({ prices }),
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    couple: () => answer(() => ({ id: 'c1', version: reads.couple })),
    linkCouple: () => ({ id: 'c2' }),
    createPackage: () => ({ package: {}, member: member({ id: 'M1', version: 9 }) }),
    unlinkCouple: () => ({ id: 'c1' }),
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role="manager" staff={powersOf('manager')} ownStaffId="S1" selectedId="M1" mayCouples maySell />
    </Providers>,
  );
  return { host, call, reads };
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

/** Link as a couple: picks Dani Free and presses Link; the open "Link as a couple" dialog is then the confirmation window. */
async function linkWindow(host: ParentNode) {
  await flush();
  await press(partnerSection(host), 'Link as a couple');
  await flush();
  const d = dlg(host, 'Link as a Couple');
  await search(d, 'da');
  await click(option(d, 'Dani Free'));
  await press(d, 'Link');
  await flush();
  return dlg(host, 'Link as a Couple');
}

/** A couples sale for an unlinked member: Dani Free is the partner; the open "Link as a couple" dialog is the confirmation window. */
async function saleWindow(host: ParentNode) {
  await flush();
  await press(personalBlock(host), 'Add a package');
  await flush();
  const d = dlg(host, 'Add a Package');
  await press(d, 'Couples Sessions');
  const select = must(d.querySelector('select'), 'price select');
  await act(async () => {
    select.value = 'couples-price';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await search(d, 'da');
  await click(option(d, 'Dani Free'));
  await press(d, 'Add the package');
  await flush();
  return dlg(host, 'Link as a Couple');
}

/** The unlink dialog, with its reason typed. */
async function unlinkDialog(host: ParentNode) {
  await flush();
  await press(partnerSection(host), 'Unlink partner');
  await flush();
  const d = dlg(host, 'Unlink Partner');
  await typeArea(d.querySelector('textarea'), 'ended');
  return d;
}
const coupled = { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } } as Partial<Member>;

describe('link a partner after a VERSION_CONFLICT', () => {
  it('a press before the re-read lands sends no second write and starts another read', async () => {
    let reads: Reads;
    const m = mount({}, { linkCouple: () => { reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(1);
    const before = calls(m.call, 'member').length;
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(1);
    expect(calls(m.call, 'member').length).toBeGreaterThan(before);
    // The reads answer from now on: the blocked press reads, and the next press sends what the read brought.
    reads.mode = 'ok';
    reads.m1 = 4;
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M4'], expected_member_versions: [4, 5] });
  });

  it('after a failed re-read a press reads again and sends nothing', async () => {
    let reads: Reads;
    const m = mount({}, { linkCouple: () => { reads.mode = 'fail'; return conflict(); } });
    reads = m.reads;
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    const before = calls(m.call, 'member').length;
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(1);
    expect(calls(m.call, 'member').length).toBeGreaterThan(before);
    expect(buttonByText(w, 'Link')?.disabled).toBe(false);
    // The second read failed too: its message shows beside the first conflict message.
    expect(w.textContent).toContain('Something went wrong. Please try again.');
  });

  it('a read that changes only the partner version lets the next press send it', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount({}, { linkCouple: () => { n += 1; if (n > 1) return { id: 'c2' }; reads.m4 = 6; return conflict(); } });
    reads = m.reads;
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M4'], expected_member_versions: [3, 6] });
  });

  it('MEMBER_ALREADY_LINKED does not block the next press', async () => {
    const m = mount({}, { linkCouple: () => problem('MEMBER_ALREADY_LINKED') });
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
  });
});

describe('a couples sale with a partner after a VERSION_CONFLICT', () => {
  it('a press before the re-read lands sends no second write and starts another read', async () => {
    let reads: Reads;
    const m = mount({}, { createPackage: () => { reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    const before = calls(m.call, 'member').length;
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    expect(calls(m.call, 'member').length).toBeGreaterThan(before);
    reads.mode = 'ok';
    reads.m1 = 4;
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M4', expected_member_version: 4, expected_partner_version: 5 });
  });

  it('after a failed re-read a press reads again and sends nothing', async () => {
    let reads: Reads;
    const m = mount({}, { createPackage: () => { reads.mode = 'fail'; return conflict(); } });
    reads = m.reads;
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    const before = calls(m.call, 'member').length;
    const partnerReads = calls(m.call, 'member').filter((c) => c[2] === 'M4').length;
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    expect(calls(m.call, 'member').length).toBeGreaterThan(before);
    expect(calls(m.call, 'member').filter((c) => c[2] === 'M4').length).toBeGreaterThan(partnerReads);
    expect(buttonByText(w, 'Link')?.disabled).toBe(false);
    expect(w.textContent).toContain('Something went wrong. Please try again.');
  });

  it('a read that changes only the partner version lets the next press send it', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount({}, {
      createPackage: () => {
        n += 1;
        if (n > 1) return { package: {}, member: member({ id: 'M1', version: 9 }) };
        reads.m4 = 6;
        return conflict();
      },
    });
    reads = m.reads;
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M4', expected_member_version: 3, expected_partner_version: 6 });
  });

  it('MEMBER_ALREADY_LINKED does not block the next press', async () => {
    const m = mount({}, { createPackage: () => problem('MEMBER_ALREADY_LINKED') });
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
  });
});

describe('unlink after a VERSION_CONFLICT', () => {
  it('a press before the re-read lands sends no second write and starts another read', async () => {
    let reads: Reads;
    const m = mount(coupled, { unlinkCouple: () => { reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    const d = await unlinkDialog(m.host);
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(1);
    const before = calls(m.call, 'couple').length;
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(1);
    expect(calls(m.call, 'couple').length).toBeGreaterThan(before);
    reads.mode = 'ok';
    reads.couple = 8;
    await press(d, 'Confirm unlinking');
    await flush();
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(2);
    expect(calls(m.call, 'unlinkCouple')[1]![3]).toEqual({ reason: 'ended', expected_version: 8 });
  });

  it('after a failed re-read a press reads again and sends nothing', async () => {
    let reads: Reads;
    const m = mount(coupled, { unlinkCouple: () => { reads.mode = 'fail'; return conflict(); } });
    reads = m.reads;
    const d = await unlinkDialog(m.host);
    await press(d, 'Confirm unlinking');
    await flush();
    const before = calls(m.call, 'couple').length;
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(1);
    expect(calls(m.call, 'couple').length).toBeGreaterThan(before);
    expect(buttonByText(d, 'Confirm unlinking')?.disabled).toBe(false);
  });

  it('a read that changes only the couple version lets the next press send it', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount(coupled, { unlinkCouple: () => { n += 1; if (n > 1) return { id: 'c1' }; reads.couple = 8; return conflict(); } });
    reads = m.reads;
    const d = await unlinkDialog(m.host);
    await press(d, 'Confirm unlinking');
    await flush();
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(2);
    expect(calls(m.call, 'unlinkCouple')[1]![3]).toEqual({ reason: 'ended', expected_version: 8 });
  });
});

/** Dani Free's reads wait until the test answers them; a second candidate, Gili Other, can be picked instead. */
function slowPartner() {
  const waiting: Array<(m: Member) => void> = [];
  const dani = (version: number) => member({ id: 'M4', display_name: 'Dani Free', version });
  const handlers: Record<string, Handler> = {
    members: () => ({
      data: [member({ id: 'M1' }), dani(5), member({ id: 'M5', display_name: 'Gili Other', version: 8 })],
      next_cursor: null,
    }),
    member: (_b, id) => (id === 'M4' ? new Promise<Member>((resolve) => waiting.push(resolve)) : member({ id: 'M1', version: 3 })),
  };
  const answer = async (i: number, version: number) => {
    waiting[i]!(dani(version));
    await flush();
  };
  return { handlers, waiting, answer };
}

describe('a late partner re-read after a VERSION_CONFLICT', () => {
  it('link: does not put the old partner back over the one picked since', async () => {
    const slow = slowPartner();
    let n = 0;
    const m = mount({}, { ...slow.handlers, linkCouple: () => { n += 1; return n === 1 ? conflict() : { id: 'c2' }; } });
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(slow.waiting).toHaveLength(1);
    await press(w, 'Cancel');
    await flush();
    const d = dlg(m.host, 'Link as a Couple');
    await search(d, 'gi');
    await click(option(d, 'Gili Other'));
    await slow.answer(0, 6);
    await press(d, 'Link');
    await flush();
    await press(dlg(m.host, 'Link as a Couple'), 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M5'], expected_member_versions: [3, 8] });
  });

  it('link: two reads of the same partner answering out of order keep the newer version', async () => {
    const slow = slowPartner();
    let n = 0;
    const m = mount({}, { ...slow.handlers, linkCouple: () => { n += 1; return n === 1 ? conflict() : { id: 'c2' }; } });
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link'); // blocked: starts a second read
    await flush();
    expect(slow.waiting).toHaveLength(2);
    await slow.answer(1, 7);
    await slow.answer(0, 6);
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M4'], expected_member_versions: [3, 7] });
  });

  it('sale: does not put the old partner back over the one picked since', async () => {
    const slow = slowPartner();
    let n = 0;
    const m = mount({}, {
      ...slow.handlers,
      createPackage: () => {
        n += 1;
        return n === 1 ? conflict() : { package: {}, member: member({ id: 'M1', version: 9 }) };
      },
    });
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(slow.waiting).toHaveLength(1);
    await press(w, 'Cancel');
    await flush();
    const d = dlg(m.host, 'Add a Package');
    await search(d, 'gi');
    await click(option(d, 'Gili Other'));
    await slow.answer(0, 6);
    await press(d, 'Add the package');
    await flush();
    await press(dlg(m.host, 'Link as a Couple'), 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M5', expected_member_version: 3, expected_partner_version: 8 });
  });

  it('sale: two reads of the same partner answering out of order keep the newer version', async () => {
    const slow = slowPartner();
    let n = 0;
    const m = mount({}, {
      ...slow.handlers,
      createPackage: () => {
        n += 1;
        return n === 1 ? conflict() : { package: {}, member: member({ id: 'M1', version: 9 }) };
      },
    });
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Link'); // blocked: starts a second read
    await flush();
    expect(slow.waiting).toHaveLength(2);
    await slow.answer(1, 7);
    await slow.answer(0, 6);
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M4', expected_partner_version: 7 });
  });
});

describe('the member block outlives other input changes', () => {
  it('link: picking another partner does not lift the block; only a landed member read does', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount({}, { linkCouple: () => { n += 1; if (n > 1) return { id: 'c2' }; reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Cancel');
    await flush();
    const d = dlg(m.host, 'Link as a Couple');
    await search(d, 'gi');
    await click(option(d, 'Gili Other'));
    await press(d, 'Link');
    await flush();
    const w2 = dlg(m.host, 'Link as a Couple');
    await press(w2, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(1);
    reads.mode = 'ok';
    reads.m1 = 4;
    await press(w2, 'Link'); // blocked: reads again, and this read lands
    await flush();
    await press(w2, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M5'], expected_member_versions: [4, 8] });
  });

  it('sale: switching the package kind does not lift the block either', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount({}, { createPackage: () => { n += 1; if (n > 1) return { package: {}, member: member({ id: 'M1', version: 9 }) }; reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    await press(w, 'Cancel');
    await flush();
    const d = dlg(m.host, 'Add a Package');
    await press(d, 'Personal Sessions');
    const select = must(d.querySelector('select'), 'price select');
    await act(async () => {
      select.value = 'personal-price';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press(d, 'Add the package');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    reads.mode = 'ok';
    reads.m1 = 4;
    await press(d, 'Add the package');
    await flush();
    await press(d, 'Add the package');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ kind: 'personal', expected_member_version: 4 });
  });
});

describe('a plain personal sale after a VERSION_CONFLICT', () => {
  it('is blocked until the re-read lands, then sends the new version', async () => {
    let reads: Reads;
    let n = 0;
    const m = mount({}, { createPackage: () => { n += 1; if (n > 1) return { package: {}, member: member({ id: 'M1', version: 9 }) }; reads.mode = 'hang'; return conflict(); } });
    reads = m.reads;
    await flush();
    await press(personalBlock(m.host), 'Add a package');
    await flush();
    const d = dlg(m.host, 'Add a Package');
    const select = must(d.querySelector('select'), 'price select');
    await act(async () => {
      select.value = 'personal-price';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press(d, 'Add the package');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    await press(d, 'Add the package');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    reads.mode = 'ok';
    reads.m1 = 4;
    await press(d, 'Add the package');
    await flush();
    await press(d, 'Add the package');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ kind: 'personal', expected_member_version: 4 });
  });
});

describe('unlink: the couple read', () => {
  it('keeps the higher version when two reads answer out of order', async () => {
    const waiting: Array<(v: number) => void> = [];
    let first = true;
    const m = mount(coupled, {
      couple: () => {
        if (first) {
          first = false;
          return { id: 'c1', version: 7 };
        }
        return new Promise((resolve) => waiting.push((v) => resolve({ id: 'c1', version: v })));
      },
      unlinkCouple: () => (calls(m.call, 'unlinkCouple').length === 1 ? conflict() : { id: 'c1' }),
    });
    const d = await unlinkDialog(m.host);
    await press(d, 'Confirm unlinking');
    await flush();
    await press(d, 'Confirm unlinking'); // blocked: a second read
    await flush();
    expect(waiting).toHaveLength(2);
    await act(async () => waiting[1]!(9));
    await flush();
    await act(async () => waiting[0]!(8)); // the older read answers last
    await flush();
    await press(d, 'Confirm unlinking');
    await flush();
    expect(calls(m.call, 'unlinkCouple')).toHaveLength(2);
    expect(calls(m.call, 'unlinkCouple')[1]![3]).toEqual({ reason: 'ended', expected_version: 9 });
  });

  it('offers Try again when the first read failed', async () => {
    let n = 0;
    const m = mount(coupled, { couple: () => (++n === 1 ? failed : { id: 'c1', version: 7 }) });
    await flush();
    await press(partnerSection(m.host), 'Unlink partner');
    await flush();
    const d = dlg(m.host, 'Unlink Partner');
    expect(buttonByText(d, 'Confirm unlinking')?.disabled).toBe(true);
    await press(d, 'Try again');
    await flush();
    expect(calls(m.call, 'couple')).toHaveLength(2);
    expect(buttonByText(d, 'Try again')).toBeNull();
    expect(buttonByText(d, 'Confirm unlinking')?.disabled).toBe(false);
  });
});

describe('a failed partner re-read after a VERSION_CONFLICT', () => {
  /** The partner's read fails until `heal()`; every other read answers. */
  function partnerDown(write: 'linkCouple' | 'createPackage') {
    let down = false;
    let n = 0;
    const done = write === 'linkCouple' ? { id: 'c2' } : { package: {}, member: member({ id: 'M1', version: 9 }) };
    const m = mount({}, {
      [write]: () => {
        n += 1;
        if (n > 1) return done;
        down = true;
        return conflict();
      },
      member: (_b, id) => {
        if (id === 'M4') return down ? failed : member({ id: 'M4', display_name: 'Dani Free', version: 6 });
        return member({ id: 'M1', version: 3 });
      },
    });
    return { ...m, heal: () => (down = false) };
  }

  it('link: Try again reads the partner, the block lifts and the next press sends', async () => {
    const m = partnerDown('linkCouple');
    const w = await linkWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(w.textContent).toContain('Something went wrong. Please try again.');
    await press(w, 'Link'); // blocked, the partner read fails again
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(1);
    m.heal();
    await press(w, 'Try again');
    await flush();
    expect(w.textContent).not.toContain('Something went wrong. Please try again.');
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'linkCouple')).toHaveLength(2);
    expect(calls(m.call, 'linkCouple')[1]![2]).toEqual({ member_ids: ['M1', 'M4'], expected_member_versions: [3, 6] });
  });

  it('sale: Try again reads the partner, the block lifts and the next press sends', async () => {
    const m = partnerDown('createPackage');
    const w = await saleWindow(m.host);
    await press(w, 'Link');
    await flush();
    expect(w.textContent).toContain('Something went wrong. Please try again.');
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(1);
    m.heal();
    await press(w, 'Try again');
    await flush();
    await press(w, 'Link');
    await flush();
    expect(calls(m.call, 'createPackage')).toHaveLength(2);
    expect(calls(m.call, 'createPackage')[1]![3]).toMatchObject({ partner_member_id: 'M4', expected_partner_version: 6 });
  });
});
