// @vitest-environment jsdom
import type { HomeAddress, Locality, Me, MyDetails, StaffCard } from '@omni/api-contract';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { DetailsForm } from '../../../src/renderer/auth/DetailsForm';
import { en } from '../appointments/bookFixtures';
import { installApi } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, expectNotStarred, expectStarred, flush, render, stubMatchMedia, typeHalfDate, typeInto } from '../helpers';
import { installAuth, problem } from './fakeAuth';

const LOCALITIES: Locality[] = [
  { code: 5000, name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' },
  { code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' },
];
const TEL_AVIV_ADDRESS: HomeAddress = { country: 'IL', city_code: 5000, city_he: 'תל אביב - יפו', city_en: 'Tel Aviv - Yafo', street: 'Dizengoff', house_number: '1' };
// A street saved before the city existed (D507): no country, no city.
const LEGACY_ADDRESS: HomeAddress = { country: null, city_code: null, city_he: null, city_en: null, street: 'Dizengoff', house_number: null };

const empty: MyDetails = { kind: 'staff', name_he: null, name_en: null, gender: null, birth_date: null, email: null, home_address: null, missing: [], locked: [] };
const filled: MyDetails = {
  kind: 'staff',
  name_he: 'דנה לוי',
  name_en: 'Dana Levi',
  first_name_he: 'דנה',
  last_name_he: 'לוי',
  first_name_en: 'Dana',
  last_name_en: 'Levi',
  gender: 'female',
  birth_date: '1990-02-03',
  email: 'dana@example.test',
  home_address: TEL_AVIV_ADDRESS,
  missing: [],
  locked: [],
};
const PARTS = { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' };
const me = (details: MyDetails): Me =>
  ({
    account_id: 'a1',
    account_version: 7,
    language: 'en',
    profile_completion_required: true,
    verified_phone_e164: '+972500000000',
    branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'] }],
    capabilities: [],
    passkey_enrollment_available: false,
    pin_set: true,
    details,
  }) as unknown as Me;

const card = (over: Partial<StaffCard> = {}): StaffCard =>
  ({ staff_id: 'S1', display_name: 'Dana', roles: ['trainer'], bio: null, photo: null, background: null, certificates: [], social_links: [], phone: null, phone_visible: false, version: 3, media_complete: true, ...over }) as StaffCard;

const prepared = (token: string, contentType = 'image/jpeg') => ({ token, contentType, byteSize: 10, thumbDataUrl: 'data:image/jpeg;base64,AA' });
const photoChosen = { file: prepared('tok-photo'), preview: null, pdf: null };

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Fn = ReturnType<typeof vi.fn<(...a: any[]) => any>>;
let call: ReturnType<typeof installApi>;
let media: Record<'choose' | 'upload' | 'discard' | 'fromBytes' | 'image', Fn>;
let client: QueryClient;

function mount(details: MyDetails, handlers: Parameters<typeof installApi>[0] = {}, meOver: Partial<Me> = {}, branchId = 'b1') {
  call = installApi({
    putMyDetails: (b: unknown) => ({ account_version: 8, details: { ...details, ...(b as object) } }),
    localities: () => ({ localities: LOCALITIES }),
    myCard: () => card(),
    saveCard: () => card({ version: 4 }),
    addCertificate: () => ({ card: card() }),
    ...handlers,
  });
  installAuth();
  (window as unknown as { desktop: Record<string, unknown> }).desktop.media = media;
  client = new QueryClient();
  vi.spyOn(client, 'invalidateQueries');
  const host = render(
    <QueryClientProvider client={client}>
      <Providers me={en}>
        <DetailsForm me={{ ...me(details), ...meOver }} branchId={branchId} />
      </Providers>
    </QueryClientProvider>,
  );
  return host;
}

beforeEach(() => {
  stubMatchMedia(() => false);
  media = {
    choose: vi.fn(async () => ({ ok: true, data: photoChosen })),
    upload: vi.fn(async (token: string) => ({ ok: true, data: { media_id: `id-${token}` } })),
    discard: vi.fn(async () => undefined),
    fromBytes: vi.fn(),
    image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })),
  };
});
afterEach(cleanup);

/** Lets a query answer and its observers (react-query notifies on a timer) reach the screen. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const byId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
const calls = (name: string) => call.mock.calls.filter((c) => c[0] === name);
const save = (host: HTMLElement) => byId(host, 'details-save');
const NAME_IDS = ['details-name-first-he', 'details-name-last-he', 'details-name-first-en', 'details-name-last-en'];
const FIELDS = [...NAME_IDS, 'details-birth-date', 'details-email', 'details-city', 'details-street', 'details-house-number'];

async function fillAll(host: HTMLElement) {
  await typeInto(byId(host, 'details-name-first-he'), 'דנה');
  await typeInto(byId(host, 'details-name-last-he'), 'לוי');
  await typeInto(byId(host, 'details-name-first-en'), 'Dana');
  await typeInto(byId(host, 'details-name-last-en'), 'Levi');
  await click(byId(host, 'details-gender-female'));
  await typeInto(byId(host, 'details-birth-date'), '1990-02-03');
  await typeInto(byId(host, 'details-email'), 'dana@example.test');
  await fillAddress(host);
}

/** Types into the city field and clicks the match. */
async function pickCity(host: HTMLElement, typed: string, shown: string) {
  const city = byId(host, 'details-city');
  await act(async () => city.focus());
  await typeInto(city, typed);
  const option = [...host.querySelectorAll('[role="option"]')].find((o) => o.textContent === shown);
  await click(option);
}

async function fillAddress(host: HTMLElement) {
  await pickCity(host, 'tel', 'Tel Aviv - Yafo');
  await typeInto(byId(host, 'details-street'), 'Dizengoff');
  await typeInto(byId(host, 'details-house-number'), '1');
}

describe('staff details form', () => {
  it('staff fill four parts in two rows', async () => {
    const host = mount(empty);
    await flush();
    const rows = [...host.querySelectorAll('.name-row')];
    expect(rows).toHaveLength(2);
    // Hebrew first, English second; in each row the first name comes before the last name and each input has its own direction
    expect([...rows[0]!.querySelectorAll('input')].map((i) => i.getAttribute('data-testid'))).toEqual(['details-name-first-he', 'details-name-last-he']);
    expect([...rows[1]!.querySelectorAll('input')].map((i) => i.getAttribute('data-testid'))).toEqual(['details-name-first-en', 'details-name-last-en']);
    expect(rows[0]!.querySelectorAll('input[dir="rtl"]')).toHaveLength(2);
    expect(rows[1]!.querySelectorAll('input[dir="ltr"]')).toHaveLength(2);
    await fillAll(host);
    await click(save(host));
    const body = calls('putMyDetails')[0]![1] as Record<string, unknown>;
    expect(body).toMatchObject(PARTS);
    expect(body).not.toHaveProperty('name_he');
    expect(body).not.toHaveProperty('name_en');
  });

  it('prefills from me.details', async () => {
    const host = mount(filled);
    await flush();
    expect(byId(host, 'details-name-first-he').value).toBe('דנה');
    expect(byId(host, 'details-name-last-he').value).toBe('לוי');
    expect(byId(host, 'details-name-first-en').value).toBe('Dana');
    expect(byId(host, 'details-name-last-en').value).toBe('Levi');
    expect(byId(host, 'details-gender-female').getAttribute('aria-pressed')).toBe('true');
    expect(byId(host, 'details-gender-male').getAttribute('aria-pressed')).toBe('false');
    expect(byId(host, 'details-birth-date').value).toBe('1990-02-03');
    expect(byId(host, 'details-email').value).toBe('dana@example.test');
    expect(byId(host, 'details-city').value).toBe('Tel Aviv - Yafo');
    expect(byId(host, 'details-street').value).toBe('Dizengoff');
    expect(byId(host, 'details-house-number').value).toBe('1');
    expect(byId(host, 'details-country').value).toBe('Israel');
    expect(byId(host, 'details-country').disabled).toBe(true);
  });

  it('the staff fields except the address are required', async () => {
    const host = mount(empty);
    await flush();
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    // each language is a first and a last name, and both languages are needed: every part says what it lacks
    expect(host.textContent!.split('Enter a first name.').length - 1).toBe(2);
    expect(host.textContent!.split('Enter a last name.').length - 1).toBe(2);
    // gender, birth date and email each say they are required; the address is optional (D507)
    expect(host.textContent!.split('This field is required.').length - 1).toBe(3);
    // one at a time: a form with only the email missing still refuses
    await fillAll(host);
    await typeInto(byId(host, 'details-email'), '');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(host.textContent!.split('This field is required.').length - 1).toBe(1);
  });

  it('the address fields have their own ids', async () => {
    const host = mount(empty);
    await flush();
    for (const id of ['details-country', 'details-city', 'details-street', 'details-house-number']) expect(byId(host, id), id).not.toBeNull();
    expect(byId(host, 'details-address')).toBeNull();
  });

  it('an empty address sends home_address: null', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    for (const id of ['details-city', 'details-street', 'details-house-number']) await typeInto(byId(host, id), '');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(1);
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ home_address: null });
  });

  it('a street alone says the city is required and sends nothing', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    for (const id of ['details-city', 'details-house-number']) await typeInto(byId(host, id), '');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    const cityField = byId(host, 'details-city').closest('.field')!;
    expect(cityField.textContent).toContain('This field is required.');
    expect(host.textContent!.split('This field is required.').length - 1).toBe(1);
  });

  it('a house number alone needs the city and the street', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    for (const id of ['details-city', 'details-street']) await typeInto(byId(host, id), '');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(host.textContent!.split('This field is required.').length - 1).toBe(2);
  });

  it('a bad street is required under its field', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await typeInto(byId(host, 'details-street'), 'א');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(byId(host, 'details-street').closest('.field')!.textContent).toContain('This field is required.');
  });

  it('sends the whole address as city code, street and house number', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await click(save(host));
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ home_address: { city_code: 5000, street: 'Dizengoff', house_number: '1' } });
  });

  it('city text typed and not picked is picked on Save when it names one city exactly', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await typeInto(byId(host, 'details-city'), 'jerusalem');
    await click(save(host));
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ home_address: { city_code: 3000, street: 'Dizengoff', house_number: '1' } });
  });

  it('city text that names no city exactly is required under the city, with no call', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await typeInto(byId(host, 'details-city'), 'Jerus');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(byId(host, 'details-city').closest('.field')!.textContent).toContain('This field is required.');
  });

  it('a legacy street without a city prefills and saves unchanged', async () => {
    const host = mount({ ...filled, home_address: LEGACY_ADDRESS });
    await flush();
    expect(byId(host, 'details-city').value).toBe('');
    expect(byId(host, 'details-street').value).toBe('Dizengoff');
    expectStarred(byId(host, 'details-city'));
    await click(save(host));
    expect(host.textContent).not.toContain('This field is required.');
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ home_address: { city_code: null, street: 'Dizengoff', house_number: null } });
  });

  it('a legacy street that is then changed needs a city', async () => {
    const host = mount({ ...filled, home_address: LEGACY_ADDRESS });
    await flush();
    await typeInto(byId(host, 'details-street'), 'Ibn Gabirol');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(byId(host, 'details-city').closest('.field')!.textContent).toContain('This field is required.');
  });

  it('a list that failed to load shows the network error and the address can still be cleared', async () => {
    const host = mount(filled, { localities: () => ({ ok: false, network: true }) });
    await settle();
    expect(host.textContent).toContain('No connection. Check your internet and try again.');
    const city = byId(host, 'details-city');
    expect(city.value).toBe('Tel Aviv - Yafo');
    await act(async () => city.focus());
    await typeInto(city, 'Jer');
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="details-city-none"]')).toBeNull();
    for (const id of ['details-city', 'details-street', 'details-house-number']) await typeInto(byId(host, id), '');
    await click(save(host));
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ home_address: null });
  });

  it('with the list not loaded, city text that was typed is required, not sent', async () => {
    const host = mount(filled, { localities: () => ({ ok: false, network: true }) });
    await flush();
    await typeInto(byId(host, 'details-city'), 'Jerusalem');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(byId(host, 'details-city').closest('.field')!.textContent).toContain('This field is required.');
  });

  it('future birth date error', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await typeInto(byId(host, 'details-birth-date'), '2999-01-01');
    await click(save(host));
    expect(host.textContent).toContain('The birth date must be in the past.');
    expect(calls('putMyDetails')).toHaveLength(0);
  });

  it('an incomplete birth date reads as invalid, not as required, and sends nothing', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await typeHalfDate(byId(host, 'details-birth-date'));
    await click(save(host));
    expect(host.textContent).toContain('The birth date must be in the past.');
    expect(calls('putMyDetails')).toHaveLength(0);
  });

  it('a FORBIDDEN save refreshes me and leaves the form', async () => {
    const done = { ...me(filled), profile_completion_required: false, account_version: 9 };
    const host = mount(empty, { putMyDetails: () => problem('FORBIDDEN', 403), me: () => done });
    await flush();
    await fillAll(host);
    await click(save(host));
    await flush();
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['me'] });
    expect(host.textContent).not.toContain('You are not allowed to do this.');
  });

  it('a FORBIDDEN save while the form is still required shows the error', async () => {
    const host = mount(empty, { putMyDetails: () => problem('FORBIDDEN', 403), me: () => me(empty) });
    await flush();
    await fillAll(host);
    await click(save(host));
    await flush();
    expect(host.textContent).toContain('You are not allowed to do this.');
  });

  it('a version conflict takes the fresh locked fields', async () => {
    let n = 0;
    const fresh: MyDetails = {
      ...filled,
      name_he: 'דנה כהן',
      name_en: 'Dana Cohen',
      first_name_he: 'דנה',
      last_name_he: 'כהן',
      first_name_en: 'Dana',
      last_name_en: 'Cohen',
      locked: ['name_he', 'name_en'],
    };
    const host = mount(empty, {
      putMyDetails: (b: unknown) => (n++ === 0 ? problem('VERSION_CONFLICT', 409) : { account_version: 10, details: { ...fresh, ...(b as object) } }),
      me: () => ({ ...me(fresh), account_version: 9 }),
    });
    await flush();
    await fillAll(host);
    await click(save(host));
    await flush();
    expect(calls('putMyDetails')).toHaveLength(2);
    expect(calls('putMyDetails')[1]![1]).toMatchObject({ first_name_he: 'דנה', last_name_he: 'כהן', first_name_en: 'Dana', last_name_en: 'Cohen', expected_version: 9 });
    expect(byId(host, 'details-name-last-he').disabled).toBe(true);
    expect(byId(host, 'details-name-last-he').value).toBe('כהן');
    expect(byId(host, 'details-name-last-en').value).toBe('Cohen');
  });

  it('save sends PUT /me/details then the photo upload and certificates', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await click(buttonByText(host.querySelector('[role="group"]') as HTMLElement, 'Choose file'));
    await click(save(host));
    const names = call.mock.calls.map((c) => c[0]).filter((n) => ['putMyDetails', 'myCard', 'saveCard'].includes(n));
    expect(names.indexOf('putMyDetails')).toBeLessThan(names.lastIndexOf('myCard'));
    expect(names.indexOf('putMyDetails')).toBeLessThan(names.indexOf('saveCard'));
    expect(calls('putMyDetails')[0]![1]).toEqual({
      ...PARTS,
      gender: 'female',
      birth_date: '1990-02-03',
      email: 'dana@example.test',
      home_address: { city_code: 5000, street: 'Dizengoff', house_number: '1' },
      expected_version: 7,
    });
    expect(calls('putMyDetails')[0]![2]).toEqual({ idempotencyKey: expect.any(String) });
    expect(media.upload).toHaveBeenCalledWith('tok-photo', 'staff_photo', 'trainer');
    expect(calls('saveCard')[0]!.slice(1, 4)).toEqual(['b1', 'S1', { photo_media_id: 'id-tok-photo', expected_version: 3 }]);
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['me'] });
    // a certificate is added through the card's certificate editor, as in the card dialog
    expect(host.querySelector('[data-testid="details-certificates"]')).not.toBeNull();
  });

  it('uploads at the chosen branch', async () => {
    const host = mount(empty, {}, { branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'] }, { branch_id: 'b2', admission: 'admitted', staff_roles: ['trainer'] }] } as Partial<Me>, 'b2');
    await flush();
    await fillAll(host);
    await click(buttonByText(host.querySelector('[role="group"]') as HTMLElement, 'Choose file'));
    await click(save(host));
    expect(calls('myCard').length).toBeGreaterThan(0);
    expect(calls('myCard').every((c) => c[1] === 'b2')).toBe(true);
    expect(calls('saveCard')[0]![1]).toBe('b2');
  });

  it('a certificate is added through the certificate editor', async () => {
    media.choose.mockResolvedValue({ ok: true, data: { file: prepared('tok-cert'), preview: prepared('tok-prev'), pdf: null } });
    const host = mount(empty);
    await flush();
    await click(host.querySelector('[data-testid="cert-add"]'));
    const groups = [...host.querySelectorAll('[role="group"]')];
    await click(buttonByText(groups[groups.length - 1] as HTMLElement, 'Choose file'));
    await typeInto(host.querySelector('[data-testid="cert-title"]'), 'Level 2');
    await click(host.querySelector('[data-testid="cert-save"]'));
    expect(calls('addCertificate')[0]![3]).toMatchObject({ title: 'Level 2' });
  });

  it('photo failure still continues with details.photoFailed', async () => {
    const host = mount(empty);
    await flush();
    await fillAll(host);
    await click(buttonByText(host.querySelector('[role="group"]') as HTMLElement, 'Choose file'));
    media.upload.mockResolvedValue({ ok: false, problem: { status: 500, code: 'UPLOAD_FAILED', fieldErrors: [] } });
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(1);
    expect(calls('saveCard')).toHaveLength(0);
    expect(host.textContent).toContain('Your details were saved, but the photo was not.');
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Continue'));
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['me'] });
    expect(calls('putMyDetails')).toHaveLength(1);
  });

  it('locked fields are read-only and sent back as received', async () => {
    const locked: MyDetails = { ...filled, email: null, home_address: null, locked: ['name_he', 'name_en', 'gender', 'birth_date'] };
    const host = mount(locked);
    await flush();
    for (const id of [...NAME_IDS, 'details-birth-date']) expect(byId(host, id).disabled).toBe(true);
    for (const g of ['male', 'female', 'other', 'prefer_not_to_say']) expect((byId(host, `details-gender-${g}`) as unknown as HTMLButtonElement).disabled).toBe(true);
    expect(byId(host, 'details-name-first-he').value).toBe('דנה');
    expect(byId(host, 'details-name-last-he').value).toBe('לוי');
    expect(byId(host, 'details-email').disabled).toBe(false);
    expect(byId(host, 'details-street').disabled).toBe(false);
    await click(byId(host, 'details-gender-male')); // a disabled chip does not change the value
    await typeInto(byId(host, 'details-email'), 'dana@example.test');
    await fillAddress(host);
    await click(save(host));
    expect(calls('putMyDetails')[0]![1]).toEqual({
      ...PARTS,
      gender: 'female',
      birth_date: '1990-02-03',
      email: 'dana@example.test',
      home_address: { city_code: 5000, street: 'Dizengoff', house_number: '1' },
      expected_version: 7,
    });
  });

  it('a locked language shows both parts read-only', async () => {
    // Hebrew is held as a whole (even a one-word name with no last name); English is still typed.
    const held: MyDetails = { ...filled, name_he: 'דנה', first_name_he: 'דנה', last_name_he: null, name_en: null, first_name_en: null, last_name_en: null, locked: ['name_he'] };
    const host = mount(held);
    await flush();
    for (const id of ['details-name-first-he', 'details-name-last-he']) {
      expect(byId(host, id).disabled, id).toBe(true);
      expectNotStarred(byId(host, id));
    }
    expect(byId(host, 'details-name-first-he').value).toBe('דנה');
    expect(byId(host, 'details-name-last-he').value).toBe('');
    for (const id of ['details-name-first-en', 'details-name-last-en']) {
      expect(byId(host, id).disabled, id).toBe(false);
      expectStarred(byId(host, id));
    }
    await typeInto(byId(host, 'details-name-first-en'), 'Dana');
    await typeInto(byId(host, 'details-name-last-en'), 'Levi');
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(1);
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ first_name_he: 'דנה', last_name_he: null, first_name_en: 'Dana', last_name_en: 'Levi' });
  });

  it('a locked field is not validated by the form', async () => {
    // the held value is sent as it was received even when it would fail today's rules (a held future date, a mixed name)
    const odd: MyDetails = { ...filled, name_he: 'Dana 1', first_name_he: 'Dana', last_name_he: '1', birth_date: '2999-01-01', locked: ['name_he', 'birth_date'] };
    const host = mount(odd);
    await flush();
    await click(save(host));
    expect(calls('putMyDetails')[0]![1]).toMatchObject({ first_name_he: 'Dana', last_name_he: '1', birth_date: '2999-01-01' });
    expect(host.textContent).not.toContain('The birth date must be in the past.');
  });

  it('a first form checks a prefilled name by its letters, as the server does', async () => {
    // not confirmed yet: nothing is locked, and the server checks every name of a first form, the stored one too
    const host = mount({ ...filled, name_he: 'Dana לוי', first_name_he: 'Dana' });
    await flush();
    await click(save(host));
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(byId(host, 'details-name-first-he').closest('.field')!.textContent).toContain('The Hebrew name must be in Hebrew letters.');
  });

  it('a first form locks nothing', async () => {
    const host = mount(empty);
    await flush();
    for (const id of FIELDS) expect(byId(host, id).disabled).toBe(false);
    for (const g of ['male', 'female', 'other', 'prefer_not_to_say']) expect((byId(host, `details-gender-${g}`) as unknown as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('staff details form, photo required (D505)', () => {
  const needsPhoto: MyDetails = { ...empty, missing: ['photo'] };
  const order = () => call.mock.calls.map((c) => c[0]).filter((n) => ['myCard', 'saveCard', 'putMyDetails'].includes(n));
  const chooseFile = (host: HTMLElement) => click(buttonByText(host.querySelector('[role="group"]') as HTMLElement, 'Choose file'));

  it('stars the photo when missing lists it, with no Optional line under it', async () => {
    const host = mount(needsPhoto);
    await flush();
    expect(host.querySelector('[data-testid="details-photo"] .field-required')).not.toBeNull();
    expect(host.querySelector('[data-testid="details-photo"]')!.textContent).not.toContain('Optional');
  });

  it('photo in missing and none chosen: details.required at the photo and no call', async () => {
    const host = mount(needsPhoto);
    await flush();
    await fillAll(host);
    await click(save(host));
    expect(byId(host, 'details-photo-error').textContent).toBe('This field is required.');
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(calls('saveCard')).toHaveLength(0);
    expect(media.upload).not.toHaveBeenCalled();
  });

  it('photo in missing: upload, saveCard, then putMyDetails, in that order', async () => {
    const host = mount(needsPhoto);
    await flush();
    await fillAll(host);
    await chooseFile(host);
    await click(save(host));
    await flush();
    const seq = order();
    expect(seq.indexOf('saveCard')).toBeGreaterThan(-1);
    expect(seq.indexOf('saveCard')).toBeLessThan(seq.indexOf('putMyDetails'));
    expect(media.upload).toHaveBeenCalledTimes(1);
    expect(calls('saveCard')[0]!.slice(1, 4)).toEqual(['b1', 'S1', { photo_media_id: 'id-tok-photo', expected_version: 3 }]);
    expect(calls('putMyDetails')).toHaveLength(1);
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['me'] });
  });

  it('photo in missing and no role at this branch: an error, nothing saved and the photo stays required', async () => {
    const host = mount(needsPhoto, {}, { branches: [] });
    await flush();
    await fillAll(host);
    await chooseFile(host);
    await click(save(host));
    await flush();
    expect(host.textContent).toContain('Something went wrong');
    expect(calls('putMyDetails')).toHaveLength(0);
    expect(calls('saveCard')).toHaveLength(0);
    expect(media.upload).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('Optional');
  });

  it('a failed saveCard shows its failure and sends no putMyDetails', async () => {
    const host = mount(needsPhoto, { saveCard: () => problem('FORBIDDEN', 403) });
    await flush();
    await fillAll(host);
    await chooseFile(host);
    await click(save(host));
    await flush();
    expect(host.textContent).toContain('You are not allowed to do this.');
    expect(calls('putMyDetails')).toHaveLength(0);
  });

  it('a putMyDetails failure after the photo saved: the retry uploads once and calls saveCard once in all', async () => {
    let n = 0;
    const host = mount(needsPhoto, {
      putMyDetails: (b: unknown) => (++n === 1 ? problem('INTERNAL_ERROR', 500) : { account_version: 8, details: { ...needsPhoto, ...(b as object) } }),
    });
    await flush();
    await fillAll(host);
    await chooseFile(host);
    await click(save(host));
    await flush();
    expect(calls('putMyDetails')).toHaveLength(1);
    await click(save(host));
    await flush();
    expect(media.upload).toHaveBeenCalledTimes(1);
    expect(calls('saveCard')).toHaveLength(1);
    expect(calls('putMyDetails')).toHaveLength(2);
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['me'] });
  });
});

describe('staff details form required marks (D503)', () => {
  const MARKED = [...NAME_IDS, 'details-birth-date', 'details-email'];

  it('stars the names, gender, birth date and email, not the optional photo or the optional address', async () => {
    const host = mount(empty);
    await flush();
    for (const id of MARKED) expectStarred(byId(host, id));
    for (const id of ['details-country', 'details-city', 'details-street', 'details-house-number']) expectNotStarred(byId(host, id));
    expect(host.querySelector('#dt-gender-label .field-required')).not.toBeNull();
    expect(host.querySelector('[data-testid="details-photo"] .field-required')).toBeNull();
  });

  it('a locked name, gender and birth date get no star (D467)', async () => {
    const host = mount({ ...filled, email: null, home_address: null, locked: ['name_he', 'gender', 'birth_date'] });
    await flush();
    expectNotStarred(byId(host, 'details-name-first-he'));
    expectNotStarred(byId(host, 'details-name-last-he'));
    expectNotStarred(byId(host, 'details-birth-date'));
    expect(host.querySelector('#dt-gender-label .field-required')).toBeNull();
    expectStarred(byId(host, 'details-name-first-en'));
    expectStarred(byId(host, 'details-name-last-en'));
    expectStarred(byId(host, 'details-email'));
  });

  it('the address stars follow the tree', async () => {
    const host = mount(empty);
    await flush();
    await typeInto(byId(host, 'details-street'), 'Dizengoff');
    expectStarred(byId(host, 'details-city'));
    expectNotStarred(byId(host, 'details-street'));
    await typeInto(byId(host, 'details-house-number'), '1');
    expectStarred(byId(host, 'details-street'));
    expectNotStarred(byId(host, 'details-country'));
  });
});
