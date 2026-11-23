// @vitest-environment jsdom
import type { Locality } from '@omni/api-contract';
import { useState } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { EMPTY_ADDRESS, type AddressDraft, type AddressErrors } from '../../../src/renderer/account/address';
import { HomeAddressFields } from '../../../src/renderer/ui/HomeAddressFields';
import { cleanup, click, expectNotStarred, expectStarred, flush, render, stubMatchMedia, typeInto } from '../helpers';

const list: Locality[] = [
  { code: 5000, name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' },
  { code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' },
  { code: 7, name_he: 'אשדוד', name_en: null },
];

let latest: AddressDraft = EMPTY_ADDRESS;

function Harness({ start = EMPTY_ADDRESS, localities = list as Locality[] | null, errors = {}, disabled = false }: { start?: AddressDraft; localities?: Locality[] | null; errors?: AddressErrors; disabled?: boolean }) {
  const [value, setValue] = useState(start);
  latest = value;
  return <HomeAddressFields value={value} onChange={setValue} localities={localities} errors={errors} disabled={disabled} testIdPrefix="t" />;
}

function mount(props: Parameters<typeof Harness>[0] = {}, lang: 'he' | 'en' = 'he') {
  return render(
    <Providers me={{ language: lang, form_of_address: 'feminine' }}>
      <Harness {...props} />
    </Providers>,
  );
}

const id = (host: HTMLElement, name: string) => host.querySelector(`[data-testid="${name}"]`) as HTMLInputElement;
const city = (host: HTMLElement) => id(host, 't-city');
const focus = (el: HTMLElement) => act(() => el.focus());
const key = (el: HTMLElement, k: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
const options = (host: HTMLElement) => [...host.querySelectorAll('[role="option"]')] as HTMLElement[];

beforeEach(() => {
  stubMatchMedia(() => false);
  latest = EMPTY_ADDRESS;
});
afterEach(cleanup);

describe('home address fields', () => {
  it('shows the heading, and the country as a disabled field that is never starred', async () => {
    const host = mount({ start: { cityCode: null, cityText: '', street: 'יפו', houseNumber: '5' } });
    await flush();
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(host.textContent).toContain('כתובת מגורים');
    const country = id(host, 't-country');
    expect(country.value).toBe('ישראל');
    expect(country.disabled).toBe(true);
    expectNotStarred(country);
  });

  it('the stars follow the tree: the city while street or house number has text, the street while the house number has', async () => {
    const host = mount();
    await flush();
    for (const name of ['t-city', 't-street', 't-house-number']) expectNotStarred(id(host, name));
    await typeInto(id(host, 't-street'), 'יפו');
    expectStarred(city(host));
    expectNotStarred(id(host, 't-street'));
    await typeInto(id(host, 't-street'), '');
    await typeInto(id(host, 't-house-number'), '5');
    expectStarred(city(host));
    expectStarred(id(host, 't-street'));
    expectNotStarred(id(host, 't-house-number'));
    await typeInto(id(host, 't-house-number'), '   ');
    expectNotStarred(city(host));
  });

  it('a disabled field has no star', async () => {
    const host = mount({ start: { cityCode: null, cityText: '', street: 'יפו', houseNumber: '5' }, disabled: true });
    await flush();
    expectNotStarred(city(host));
    expectNotStarred(id(host, 't-street'));
  });

  it('the house number keeps only the allowed characters, the first ten', async () => {
    const host = mount();
    await flush();
    await typeInto(id(host, 't-house-number'), '12 א/ב-3.#x');
    expect(id(host, 't-house-number').value).toBe('12א/ב3x');
    await typeInto(id(host, 't-house-number'), '123456789012345');
    expect(id(host, 't-house-number').value).toBe('1234567890');
    expect(latest.houseNumber).toBe('1234567890');
  });

  it('the street field has a length cap', async () => {
    const host = mount();
    await flush();
    expect(id(host, 't-street').maxLength).toBeGreaterThan(0);
  });

  it('the city is a combobox with the search placeholder', async () => {
    const host = mount();
    await flush();
    const c = city(host);
    expect(c.getAttribute('role')).toBe('combobox');
    expect(c.getAttribute('aria-autocomplete')).toBe('list');
    expect(c.getAttribute('aria-expanded')).toBe('false');
    expect(c.placeholder).toBe('חיפוש יישוב');
    expect(c.getAttribute('aria-controls')).toBe(host.querySelector('[role="listbox"]')?.id);
  });

  it('lists the matches while the field has focus, and a click picks one', async () => {
    const host = mount();
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'ירוש');
    expect(city(host).getAttribute('aria-expanded')).toBe('true');
    expect(options(host).map((o) => o.textContent)).toEqual(['ירושלים']);
    await click(options(host)[0]!);
    expect(city(host).value).toBe('ירושלים');
    expect(latest.cityCode).toBe(3000);
    expect(options(host)).toHaveLength(0);
    expect(city(host).getAttribute('aria-expanded')).toBe('false');
  });

  it('ArrowDown then Enter picks, ArrowUp wraps to the last', async () => {
    const host = mount();
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'י');
    const names = options(host).map((o) => o.textContent);
    expect(names.length).toBeGreaterThan(1);
    await key(city(host), 'ArrowDown');
    expect(city(host).getAttribute('aria-activedescendant')).toBe(options(host)[0]!.id);
    await key(city(host), 'ArrowUp');
    expect(city(host).getAttribute('aria-activedescendant')).toBe(options(host)[names.length - 1]!.id);
    await key(city(host), 'ArrowDown');
    await key(city(host), 'Enter');
    expect(city(host).value).toBe(names[0]);
    expect(latest.cityCode).not.toBeNull();
  });

  it('the row an arrow key moves to is scrolled into view', async () => {
    const seen: string[] = [];
    const proto = Element.prototype as unknown as { scrollIntoView: ((o?: unknown) => void) | undefined };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      seen.push(this.id);
    };
    try {
      const host = mount();
      await flush();
      await focus(city(host));
      await typeInto(city(host), 'י');
      await key(city(host), 'ArrowDown');
      expect(seen).toEqual([options(host)[0]!.id]);
      await key(city(host), 'ArrowUp');
      expect(seen.at(-1)).toBe(options(host).at(-1)!.id);
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it('Enter with nothing chosen does not pick', async () => {
    const host = mount();
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'ירוש');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => void city(host).dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(false);
    expect(latest.cityCode).toBeNull();
  });

  it('Escape closes the list', async () => {
    const host = mount();
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'ירוש');
    expect(options(host)).toHaveLength(1);
    await key(city(host), 'Escape');
    expect(options(host)).toHaveLength(0);
    expect(city(host).getAttribute('aria-expanded')).toBe('false');
    await typeInto(city(host), 'ירושל');
    expect(options(host)).toHaveLength(1);
  });

  it('says so when nothing matches', async () => {
    const host = mount();
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'zzzz');
    expect(options(host)).toHaveLength(0);
    expect(host.querySelector('[data-testid="t-city-none"]')?.textContent).toBe('לא נמצא יישוב מתאים');
  });

  it('a list taller than fifty is cut to fifty', async () => {
    const many: Locality[] = Array.from({ length: 80 }, (_, i) => ({ code: i + 1, name_he: `עיר ${i}`, name_en: null }));
    const host = mount({ localities: many });
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'עיר');
    expect(options(host)).toHaveLength(50);
  });

  it('English names show in English, and the pick writes the English name', async () => {
    const host = mount({}, 'en');
    await flush();
    expect(host.textContent).toContain('Home address');
    expect(id(host, 't-country').value).toBe('Israel');
    await focus(city(host));
    await typeInto(city(host), 'jeru');
    expect(options(host).map((o) => o.textContent)).toEqual(['Jerusalem']);
    await click(options(host)[0]!);
    expect(city(host).value).toBe('Jerusalem');
    expect(latest.cityCode).toBe(3000);
  });

  it('typing after a pick clears the code; emptying the text clears the city', async () => {
    const host = mount({ start: { cityCode: 3000, cityText: 'ירושלים', street: '', houseNumber: '' } });
    await flush();
    await focus(city(host));
    expect(options(host)).toHaveLength(0);
    await typeInto(city(host), 'ירושלי');
    expect(latest.cityCode).toBeNull();
    expect(options(host)).toHaveLength(1);
    await typeInto(city(host), '');
    expect(latest).toEqual({ cityCode: null, cityText: '', street: '', houseNumber: '' });
    expect(options(host)).toHaveLength(0);
  });

  it('while the list has not loaded: no list, no no-match line, and the field stays editable', async () => {
    const host = mount({ localities: null, start: { cityCode: 3000, cityText: 'ירושלים', street: '', houseNumber: '' } });
    await flush();
    await focus(city(host));
    await typeInto(city(host), 'ירוש');
    expect(options(host)).toHaveLength(0);
    expect(host.querySelector('[data-testid="t-city-none"]')).toBeNull();
    expect(city(host).getAttribute('aria-expanded')).toBe('false');
    await typeInto(city(host), '');
    expect(latest.cityCode).toBeNull();
    expect(city(host).disabled).toBe(false);
  });

  it('an error shows under its field', async () => {
    const host = mount({ errors: { city_code: 'details.required' } });
    await flush();
    const c = city(host);
    expect(c.getAttribute('aria-invalid')).toBe('true');
    expect(host.textContent).toContain('צריך למלא את השדה הזה.');
    expect(host.querySelectorAll('.field-error')).toHaveLength(1);
  });

  it('a disabled address cannot be edited and lists nothing', async () => {
    const host = mount({ disabled: true });
    await flush();
    expect(city(host).disabled).toBe(true);
    expect(id(host, 't-street').disabled).toBe(true);
    expect(id(host, 't-house-number').disabled).toBe(true);
  });
});
