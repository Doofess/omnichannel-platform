// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PriceEntry } from '@omni/api-contract';
import { formatNis, salesPowers } from '@omni/client-core/sales';
import { Providers } from '../../../src/renderer/app/Providers';
import { SalesPage } from '../../../src/renderer/sales/SalesPage';
import { en, must } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, expectStarred, labelText, click, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CHAIN_ADMIN = ['price_list.read', 'price_list.edit'];
const RECEPTIONIST = ['price_list.read'];

const entry = (price_id: string, kind: string, size: number, level: number, price_minor: number, version = 1): PriceEntry => ({
  price_id,
  kind,
  size,
  level,
  price_minor,
  version,
});
// Deliberately out of order: the page sorts personal first, then couples, by size and level.
const PRICES = (): PriceEntry[] => [entry('p2', 'couples', 6, 1, 70000, 3), entry('p1', 'personal', 12, 2, 108000), entry('p3', 'personal', 1, 1, 15000)];

const problem = (code: string, status = 409) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const NETWORK = { ok: false, network: true };

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Providers me={en}>{ui}</Providers>
  </QueryClientProvider>
);

/** `lists` is what each successive GET price-list answers; the last one repeats. */
function mount(perms: string[], handlers: Record<string, Handler> = {}, lists: PriceEntry[][] = [PRICES()]) {
  let n = 0;
  const call = installApi({
    priceList: () => ({ prices: lists[Math.min(n++, lists.length - 1)] }),
    ...handlers,
  });
  const host = render(wrap(<SalesPage branchId="b1" role="manager" powers={salesPowers(perms)} />));
  return { host, call };
}

const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const tag = (scope: ParentNode, id: string) => must(scope.querySelector<HTMLElement>(`[data-testid="${id}"]`), id);
const row = (host: ParentNode, id: string) => must(host.querySelector<HTMLElement>(`[data-price="${id}"]`), `row ${id}`);
const dialog = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'window');
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const field = (scope: ParentNode, label: string) => {
  const l = [...scope.querySelectorAll('label')].find((x) => labelText(x) === label);
  return must(l ? scope.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(l.htmlFor)}`) : null, `field ${label}`);
};
async function typeText(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  if (el instanceof HTMLInputElement) return typeInto(el, value);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const idemKey = (c: unknown[]) => (c[c.length - 1] as { idempotencyKey: string }).idempotencyKey;
const ready = (host: ParentNode) => vi.waitFor(() => expect(host.querySelectorAll('[data-price]').length).toBeGreaterThan(0));

/** Opens Change for a row, types the price and reason, presses Continue. */
async function toChangeConfirm(host: HTMLElement, id: string, price: string, reason = 'Annual review') {
  await click(tag(row(host, id), 'price-change'));
  const w = dialog(host);
  await typeText(field(w, 'Price (₪)'), price);
  await typeText(field(w, 'Reason'), reason);
  await press(w, 'Continue');
  return w;
}

describe('list and gates', () => {
  it('the_title_carries_the_receipt_icon_D437', async () => {
    const { host } = mount(RECEPTIONIST);
    await ready(host);
    expect(host.querySelector('h1 > svg[data-icon="receipt"]')).not.toBeNull();
  });

  it('a receptionist sees the live entries grouped and sorted and no edit buttons', async () => {
    const { host } = mount(RECEPTIONIST);
    await ready(host);
    expect([...host.querySelectorAll('[data-price]')].map((r) => r.getAttribute('data-price'))).toEqual(['p3', 'p1', 'p2']);
    expect(row(host, 'p1').textContent).toContain('Personal, pack of 12, level 2');
    expect(row(host, 'p1').textContent).toContain(formatNis(108000, 'en'));
    for (const id of ['price-add', 'price-change', 'price-retire']) expect(host.querySelector(`[data-testid="${id}"]`)).toBeNull();
  });

  it('a chain admin sees add, and change and retire on every row', async () => {
    const { host } = mount(CHAIN_ADMIN);
    await ready(host);
    expect(host.querySelectorAll('[data-testid="price-add"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid="price-change"]')).toHaveLength(3);
    const pencil = host.querySelector('[data-testid="price-change"]')!;
    expect(pencil.getAttribute('aria-label')).toBe('Change price');
    expect(pencil.textContent).toBe('');
    expect(host.querySelectorAll('[data-testid="price-retire"]')).toHaveLength(3);
  });
});

describe('change', () => {
  it('stars the price and the reason', async () => {
    const { host } = mount(CHAIN_ADMIN);
    await ready(host);
    await click(tag(row(host, 'p1'), 'price-change'));
    const w = dialog(host);
    expectStarred(field(w, 'Price (₪)'));
    expectStarred(field(w, 'Reason'));
  });

  it('refuses abc and a blank reason, with no request', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { updatePrice: () => entry('p1', 'personal', 12, 2, 120000, 2) });
    await ready(host);
    await click(tag(row(host, 'p1'), 'price-change'));
    const w = dialog(host);
    await typeText(field(w, 'Price (₪)'), 'abc');
    await typeText(field(w, 'Reason'), 'Annual review');
    await press(w, 'Continue');
    expect(w.textContent).toContain('Enter a price above 0, up to 1,000,000 ₪');
    await typeText(field(w, 'Price (₪)'), '1,200');
    await typeText(field(w, 'Reason'), '   ');
    await press(w, 'Continue');
    expect(w.textContent).toContain('A reason is required.');
    expect(w.textContent).not.toContain('will no longer');
    expect(calls(call, 'updatePrice')).toHaveLength(0);
  });

  it('Continue shows old and new, Confirm sends the body and announces the change, then the list reloads', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { updatePrice: () => entry('p1', 'personal', 12, 2, 120000, 2) });
    await ready(host);
    const w = await toChangeConfirm(host, 'p1', '1,200', '  Annual review ');
    expect(w.textContent).toContain('Personal, pack of 12, level 2');
    expect(w.textContent).toContain(formatNis(108000, 'en'));
    expect(w.textContent).toContain(formatNis(120000, 'en'));
    expect(calls(call, 'updatePrice')).toHaveLength(0);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'updatePrice')).toHaveLength(1));
    const c = calls(call, 'updatePrice')[0]!;
    expect(c.slice(0, 4)).toEqual(['updatePrice', 'b1', 'p1', { price_minor: 120000, reason: 'Annual review', expected_version: 1 }]);
    await vi.waitFor(() => expect(host.textContent).toContain('Price changed'));
    await vi.waitFor(() => expect(calls(call, 'priceList')).toHaveLength(2));
  });

  it('on VERSION_CONFLICT the window shows the winner as old and the next Confirm sends the new version under a new key', async () => {
    let n = 0;
    const { host, call } = mount(
      CHAIN_ADMIN,
      { updatePrice: () => (n++ === 0 ? problem('VERSION_CONFLICT') : entry('p1', 'personal', 12, 2, 120000, 3)) },
      [PRICES(), [entry('p1', 'personal', 12, 2, 110000, 2)]],
    );
    await ready(host);
    const w = await toChangeConfirm(host, 'p1', '1200');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('updated in the meantime'));
    await vi.waitFor(() => expect(w.textContent).toContain(formatNis(110000, 'en')));
    expect(w.textContent).not.toContain(formatNis(108000, 'en'));
    expect(must(buttonByText(w, 'Confirm'), 'Confirm').disabled).toBe(false);
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'updatePrice')).toHaveLength(2));
    const [first, second] = calls(call, 'updatePrice') as [unknown[], unknown[]];
    expect(first[3]).toEqual({ price_minor: 120000, reason: 'Annual review', expected_version: 1 });
    expect(second[3]).toEqual({ price_minor: 120000, reason: 'Annual review', expected_version: 2 });
    expect(idemKey(second)).not.toBe(idemKey(first));
  });

  it('on VERSION_CONFLICT with the entry gone, Confirm turns off', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { updatePrice: () => problem('VERSION_CONFLICT') }, [PRICES(), PRICES().filter((p) => p.price_id !== 'p1')]);
    await ready(host);
    const w = await toChangeConfirm(host, 'p1', '1200');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('removed from the price list'));
    expect(must(buttonByText(w, 'Confirm'), 'Confirm').disabled).toBe(true);
    expect(calls(call, 'updatePrice')).toHaveLength(1);
  });
});

describe('retire', () => {
  it('stars the reason and has no price field', async () => {
    const { host } = mount(CHAIN_ADMIN);
    await ready(host);
    await click(tag(row(host, 'p1'), 'price-retire'));
    const w = dialog(host);
    expectStarred(field(w, 'Reason'));
    expect([...w.querySelectorAll('label')].some((l) => labelText(l) === 'Price (₪)')).toBe(false);
  });

  it('asks for a reason, confirms the removal, then sends reason and version', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { retirePrice: () => entry('p1', 'personal', 12, 2, 108000, 2) });
    await ready(host);
    await click(tag(row(host, 'p1'), 'price-retire'));
    const w = dialog(host);
    await press(w, 'Continue');
    expect(w.textContent).toContain('A reason is required.');
    await typeText(field(w, 'Reason'), 'Discontinued');
    await press(w, 'Continue');
    expect(w.textContent).toContain('will no longer be sold');
    expect(w.textContent).toContain('Personal, pack of 12, level 2');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'retirePrice')).toHaveLength(1));
    expect(calls(call, 'retirePrice')[0]!.slice(0, 4)).toEqual(['retirePrice', 'b1', 'p1', { reason: 'Discontinued', expected_version: 1 }]);
    await vi.waitFor(() => expect(host.textContent).toContain('Entry removed'));
    await vi.waitFor(() => expect(calls(call, 'priceList')).toHaveLength(2));
  });

  it('PRICE_RETIRED turns Confirm off and reloads the list', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { retirePrice: () => problem('PRICE_RETIRED') }, [PRICES(), PRICES().filter((p) => p.price_id !== 'p1')]);
    await ready(host);
    await click(tag(row(host, 'p1'), 'price-retire'));
    const w = dialog(host);
    await typeText(field(w, 'Reason'), 'Discontinued');
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('This entry was removed from the price list'));
    expect(must(buttonByText(w, 'Confirm'), 'Confirm').disabled).toBe(true);
    await vi.waitFor(() => expect(calls(call, 'priceList')).toHaveLength(2));
  });
});

describe('add', () => {
  const chip = (scope: ParentNode, attr: string, value: string | number) => must(scope.querySelector<HTMLElement>(`[data-${attr}="${value}"]`), `${attr} ${value}`);
  const confirmEnabled = (w: ParentNode) => !must(buttonByText(w, 'Continue'), 'Continue').disabled;

  async function fillNew(host: HTMLElement) {
    await click(tag(host, 'price-add'));
    const w = dialog(host);
    await click(chip(w, 'kind', 'couples'));
    await click(chip(w, 'size', 12));
    await click(chip(w, 'level', 3));
    await typeText(field(w, 'Price (₪)'), '2500');
    await typeText(field(w, 'Reason'), 'New offer');
    return w;
  }

  it('stars the price and the reason', async () => {
    const { host } = mount(CHAIN_ADMIN);
    await ready(host);
    await click(tag(host, 'price-add'));
    const w = dialog(host);
    expectStarred(field(w, 'Price (₪)'));
    expectStarred(field(w, 'Reason'));
  });

  it('a live triple shows the hint and keeps Continue off; a free one clears it', async () => {
    const { host } = mount(CHAIN_ADMIN);
    await ready(host);
    await click(tag(host, 'price-add'));
    const w = dialog(host);
    await click(chip(w, 'kind', 'personal'));
    await click(chip(w, 'size', 12));
    await click(chip(w, 'level', 2)); // p1 is live
    expect(w.textContent).toContain('Already on the list.');
    expect(confirmEnabled(w)).toBe(false);
    await click(chip(w, 'level', 3));
    expect(w.textContent).not.toContain('Already on the list.');
    expect(confirmEnabled(w)).toBe(true);
  });

  it('Confirm sends kind, size, level, price and reason, then announces the entry', async () => {
    const { host, call } = mount(CHAIN_ADMIN, { createPrice: () => entry('p9', 'couples', 12, 3, 250000) });
    await ready(host);
    const w = await fillNew(host);
    await press(w, 'Continue');
    expect(w.textContent).toContain('Couples, pack of 12, level 3');
    expect(w.textContent).toContain(formatNis(250000, 'en'));
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createPrice')).toHaveLength(1));
    expect(calls(call, 'createPrice')[0]!.slice(0, 3)).toEqual([
      'createPrice',
      'b1',
      { kind: 'couples', size: 12, level: 3, price_minor: 250000, reason: 'New offer' },
    ]);
    await vi.waitFor(() => expect(host.textContent).toContain('Entry added'));
    await vi.waitFor(() => expect(calls(call, 'priceList')).toHaveLength(2));
  });

  it('PRICE_TAKEN returns to the form with the error and the hint', async () => {
    const taken = [...PRICES(), entry('p9', 'couples', 12, 3, 250000)];
    const { host } = mount(CHAIN_ADMIN, { createPrice: () => problem('PRICE_TAKEN') }, [PRICES(), taken]);
    await ready(host);
    const w = await fillNew(host);
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('This price is already on the list.'));
    expect(buttonByText(w, 'Confirm')).toBeNull();
    expect(w.querySelector('textarea')).not.toBeNull();
    await vi.waitFor(() => expect(w.textContent).toContain('Already on the list.'));
    expect(confirmEnabled(w)).toBe(false);
  });

  it('a dropped connection and a second press send the same key and the same body', async () => {
    let n = 0;
    const { host, call } = mount(CHAIN_ADMIN, { createPrice: () => (n++ === 0 ? NETWORK : entry('p9', 'couples', 12, 3, 250000)) });
    await ready(host);
    const w = await fillNew(host);
    await press(w, 'Continue');
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(w.textContent).toContain('connection'));
    await press(w, 'Confirm');
    await vi.waitFor(() => expect(calls(call, 'createPrice')).toHaveLength(2));
    const [a, b] = calls(call, 'createPrice') as [unknown[], unknown[]];
    expect(b[2]).toEqual(a[2]);
    expect(idemKey(b)).toBe(idemKey(a));
    await vi.waitFor(() => expect(host.textContent).toContain('Entry added'));
  });
});
