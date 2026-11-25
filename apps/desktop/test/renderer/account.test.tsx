import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeAddress, Locality, Me } from '@omni/api-contract';
import { Providers } from '../../src/renderer/app/Providers';
import { AccountPage } from '../../src/renderer/account/AccountPage';
import type { StaffRole } from '../../src/renderer/app/actingRole';
import { buttonByText, cleanup, click, pasteInto, render, stubMatchMedia, typeInto } from './helpers';
import { problem } from './auth/fakeAuth';
import { installApi } from './calendar/fakeApi';

const me = (role: string, extra: Record<string, unknown> = {}): Me =>
  ({
    account_id: 'acc1',
    account_version: 4,
    language: 'en',
    form_of_address: 'feminine',
    profile_completion_required: false,
    verified_phone_e164: '+972501234567',
    branches: [{ branch_id: 'b1', staff_roles: [role] }],
    capabilities: [],
    passkey_enrollment_available: false,
    ...extra,
  }) as unknown as Me;

const LOCALITIES: Locality[] = [
  { code: 5000, name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' },
  { code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' },
];
const ADDRESS: HomeAddress = { country: 'IL', city_code: 5000, city_he: 'תל אביב - יפו', city_en: 'Tel Aviv - Yafo', street: 'Dizengoff', house_number: '1' };
// A street saved before the city existed (D507): no country, no city.
const LEGACY_ADDRESS: HomeAddress = { country: null, city_code: null, city_he: null, city_en: null, street: 'Dizengoff', house_number: null };
const localitiesAnswer = { ok: true, data: { localities: LOCALITIES } };

const details = {
  kind: 'staff',
  name_he: 'דנה לוי',
  name_en: 'Dana Levi',
  gender: 'female',
  birth_date: '1990-02-03',
  email: 'dana@x.test',
  home_address: ADDRESS,
  missing: [],
  locked: ['name_he', 'name_en', 'gender', 'birth_date'],
};

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function install(changePin: (current: string, pin: string) => Promise<unknown> = async () => ({ ok: true, data: null })) {
  const setIdleMinutes = vi.fn(async (n: number) => ({ ok: true, data: n }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = vi.fn<(...a: any[]) => Promise<unknown>>(async (method: string) =>
    method === 'localities' ? localitiesAnswer : { ok: true, data: { language: 'en', version: 5, updated_at: 'x' } },
  );
  const signOut = vi.fn(async () => ({ ok: true, data: null }));
  const changePinSpy = vi.fn(changePin);
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    api: { call },
    settings: { idleMinutes: vi.fn(async () => ({ ok: true, data: 15 })), setIdleMinutes },
    auth: { signOut, changePin: changePinSpy },
  };
  return { setIdleMinutes, call, signOut, changePin: changePinSpy };
}

function mount(role: string, extra: Partial<Parameters<typeof AccountPage>[0]> = {}) {
  return render(
    <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
      <AccountPage
        me={me(role)}
        branchId="b1"
        displayName="Dana Levi"
        themePreference="system"
        onThemePreferenceChange={() => {}}
        onMeChanged={() => {}}
        acting={{ role: role as 'trainer', staffRoles: [role as 'trainer'], setRole: () => {} }}
        {...extra}
      />
    </Providers>,
  );
}

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

describe('settings page (D425, D426)', () => {
  it('the_title_carries_the_settings_icon_D437', async () => {
    install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('h1 > svg[data-icon="gear-six"]')).not.toBeNull();
  });

  it('the_page_is_called_settings', async () => {
    install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('h1')!.textContent).toBe('Settings');
  });

  it('the_name_and_acting_role_show_first', async () => {
    install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('[data-testid="account-name"]')!.textContent).toBe('Dana Levi');
    expect(host.querySelector('[data-testid="account-role"]')!.textContent).toBe('Trainer');
    expect(host.querySelector('[data-acting-role]')).toBeNull();
  });

  it('the_acting_role_line_and_each_switcher_chip_show_the_role_icon', async () => {
    install();
    const host = mount('trainer', { acting: { role: 'receptionist', staffRoles: ['receptionist', 'trainer'], setRole: () => {} } });
    await flush();
    expect(host.querySelector('[data-testid="account-role"] [data-role-word] svg')).not.toBeNull();
    const chips = [...host.querySelectorAll<HTMLElement>('[data-acting-role]')];
    expect(chips).toHaveLength(2);
    expect(chips.every((c) => c.querySelector('[data-role-word] svg') !== null)).toBe(true);
  });

  it('the_phone_shows_in_the_national_form', async () => {
    install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('.account-phone')!.textContent).toBe('050-123-4567');
  });

  it('the_role_line_follows_the_switch', async () => {
    install();
    const roles = ['trainer', 'receptionist'] as const;
    const page = (role: 'trainer' | 'receptionist', setRole: (r: StaffRole) => void) => (
      <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
        <AccountPage
          me={me('trainer')}
          branchId="b1"
          displayName="Dana Levi"
          themePreference="system"
          onThemePreferenceChange={() => {}}
          onMeChanged={() => {}}
          acting={{ role, staffRoles: roles, setRole }}
        />
      </Providers>
    );
    const setRole = vi.fn();
    const host = render(page('trainer', setRole));
    await flush();
    expect(host.querySelector('[data-testid="account-role"]')!.textContent).toBe('Trainer');
    act(() => host.querySelector<HTMLElement>('[data-acting-role="receptionist"]')!.click());
    expect(setRole).toHaveBeenCalledWith('receptionist');
    cleanup();
    const after = render(page('receptionist', setRole));
    await flush();
    expect(after.querySelector('[data-testid="account-role"]')!.textContent).toBe('Receptionist');
  });

  it('no_name_still_shows_the_role', async () => {
    install();
    const host = mount('trainer', { displayName: null });
    await flush();
    expect(host.querySelector('[data-testid="account-name"]')).toBeNull();
    expect(host.querySelector('[data-testid="account-role"]')!.textContent).toBe('Trainer');
  });

  it('display_heads_appearance_and_language', async () => {
    install();
    const host = mount('trainer');
    await flush();
    const heading = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Display')!;
    expect(heading).toBeTruthy();
    const follows = (el: Element | null) => !!(heading.compareDocumentPosition(el!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(host.querySelector('[data-theme-choice]'))).toBe(true);
    expect(follows(host.querySelector('[data-language]'))).toBe(true);
  });

  it('each appearance choice shows its icon before the words', async () => {
    install();
    const host = mount('trainer');
    await flush();
    const want: Record<string, [string, string]> = { light: ['sun', 'Light'], dark: ['moon', 'Dark'], system: ['desktop', 'Device setting'] };
    const buttons = [...host.querySelectorAll<HTMLElement>('[data-theme-choice]')];
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      const [icon, label] = want[b.dataset.themeChoice!]!;
      const svg = b.querySelector('svg')!;
      expect(svg.getAttribute('data-icon')).toBe(icon);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(b.firstElementChild).toBe(svg);
      expect(b.textContent).toBe(label);
    }
  });

  it('sections_are_in_order', async () => {
    install();
    const host = render(
      <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
        <AccountPage
          me={me('trainer', { pin_set: true, details })}
          branchId="b1"
          displayName="Dana Levi"
          themePreference="system"
          onThemePreferenceChange={() => {}}
          onMeChanged={() => {}}
          acting={{ role: 'trainer', staffRoles: ['trainer', 'receptionist'], setRole: () => {} }}
        />
      </Providers>,
    );
    await flush();
    const display = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Display');
    const sels: [string, Element | null | undefined][] = [
      ['name', host.querySelector('[data-testid="account-name"]')],
      ['role', host.querySelector('[data-testid="account-role"]')],
      ['phone', host.querySelector('.account-phone')],
      ['details', host.querySelector('[data-testid="account-details"]')],
      ['switch', host.querySelector('[data-acting-role]')],
      ['pin', host.querySelector('#account-pin')],
      ['idle', host.querySelector('[data-idle-value]')],
      ['display', display],
      ['theme', host.querySelector('[data-theme-choice]')],
      ['language', host.querySelector('[data-language]')],
      ['colours', host.querySelector('#account-colours')],
      ['signout', host.querySelector('[data-sign-out]')],
    ];
    for (const [name, el] of sels) expect(el, name).toBeTruthy();
    for (let i = 1; i < sels.length; i += 1) {
      const prev = sels[i - 1]!;
      expect(!!(prev[1]!.compareDocumentPosition(sels[i]![1]!) & Node.DOCUMENT_POSITION_FOLLOWING), `${prev[0]} before ${sels[i]![0]}`).toBe(true);
    }
  });

  it('each_heading_owns_only_its_part', async () => {
    install();
    const host = render(
      <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
        <AccountPage
          me={me('trainer', { pin_set: true, details })}
          branchId="b1"
          displayName="Dana Levi"
          themePreference="system"
          onThemePreferenceChange={() => {}}
          onMeChanged={() => {}}
          acting={{ role: 'trainer', staffRoles: ['trainer'], setRole: () => {} }}
        />
      </Providers>,
    );
    await flush();
    // Display is a section of its own: appearance and language, and nothing else of the page.
    const display = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Display')!;
    const section = display.closest('section[aria-labelledby]')!;
    expect(section.getAttribute('aria-labelledby')).toBe(display.id);
    expect(display.id).not.toBe('');
    expect(section.querySelector('[data-theme-choice]')).toBeTruthy();
    expect(section.querySelector('[data-language]')).toBeTruthy();
    for (const other of ['#account-colours', '#account-pin', '[data-idle-value]', '[data-sign-out]', '[data-testid="account-details"]']) {
      expect(section.querySelector(other), other).toBeNull();
    }
    // The PIN and the idle time belong to the account part, so they come before the Display heading.
    const follows = (el: Element | null) => !!(display.compareDocumentPosition(el!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(host.querySelector('#account-pin'))).toBe(false);
    expect(follows(host.querySelector('[data-idle-value]'))).toBe(false);
    // The appointment colours are headed like Display, not labelled like one of its settings.
    const colours = host.querySelector('#account-colours')!;
    expect(colours.tagName).toBe('H2');
    expect(colours.textContent).toBe('Appointment colours');
  });
});

describe('branch row', () => {
  it('the Branch row shows the current branch and Switch branch when given', async () => {
    install();
    const onSwitch = vi.fn();
    const host = mount('trainer', { branch: { name: 'Landmark TLV', onSwitch } });
    await flush();
    const row = host.querySelector('[data-testid="account-branch"]')!.parentElement!;
    expect(row.className).toBe('account-group');
    expect(row.textContent).toContain('Branch');
    expect(row.textContent).toContain('Landmark TLV');
    await click(host.querySelector('[data-testid="switch-branch"]'));
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('no row without it', async () => {
    install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('[data-testid="switch-branch"]')).toBeNull();
  });
});

describe('account page', () => {
  it('idle selector is read-only for a trainer', async () => {
    const { setIdleMinutes } = install();
    const host = mount('trainer');
    await flush();
    expect(host.querySelector('select[data-idle]')).toBeNull();
    expect(host.querySelector('[data-idle-value]')!.textContent).toContain('15');
    expect(setIdleMinutes).not.toHaveBeenCalled();
  });

  it('a fitness manager may change the idle minutes (D336), a receptionist may not', async () => {
    install();
    const f = mount('fitness_manager');
    await flush();
    expect(f.querySelector('select[data-idle]')).not.toBeNull();
    cleanup();
    const r = mount('receptionist');
    await flush();
    expect(r.querySelector('select[data-idle]')).toBeNull();
  });

  it('manager change calls setIdleMinutes(30)', async () => {
    const { setIdleMinutes } = install();
    const host = mount('manager');
    await flush();
    const select = host.querySelector<HTMLSelectElement>('select[data-idle]')!;
    expect([...select.options].map((o) => o.value)).toEqual(Array.from({ length: 24 }, (_, i) => String((i + 1) * 5)));
    expect(select.value).toBe('15');
    act(() => {
      select.value = '30';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(setIdleMinutes).toHaveBeenCalledWith(30);
  });

  it('shows no form-of-address choice and shows my details read-only', async () => {
    install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    expect(host.querySelector('[data-form]')).toBeNull();
    const section = host.querySelector('[data-testid="account-details"]')!;
    expect(section.querySelector('h2')!.textContent).toBe('My details');
    for (const text of ['Dana Levi', 'דנה לוי', 'Female', 'February', '1990']) expect(section.textContent, text).toContain(text);
    // the birth date reads as a date, not as the stored value
    expect(section.textContent).not.toContain('1990-02-03');
    // Names, gender and birth date are not editable here (D467): only the email and the home address are inputs.
    expect([...section.querySelectorAll('input')].map((i) => i.getAttribute('data-testid'))).toEqual([
      'account-email',
      'account-country',
      'account-city',
      'account-street',
      'account-house-number',
    ]);
    expect(section.textContent).toContain('Home address');
    expect((section.querySelector('[data-testid="account-city"]') as HTMLInputElement).value).toBe('Tel Aviv - Yafo');
    expect((section.querySelector('[data-testid="account-street"]') as HTMLInputElement).value).toBe('Dizengoff');
    expect((section.querySelector('[data-testid="account-house-number"]') as HTMLInputElement).value).toBe('1');
    const country = section.querySelector('[data-testid="account-country"]') as HTMLInputElement;
    expect(country.value).toBe('Israel');
    expect(country.disabled).toBe(true);
  });

  it('a member sees no address fields and the list is not read', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details: { ...details, kind: 'client', home_address: null } }) });
    await flush();
    expect(host.querySelector('[data-testid="account-city"]')).toBeNull();
    expect(host.querySelector('[data-testid="account-street"]')).toBeNull();
    expect(call).not.toHaveBeenCalledWith('localities');
  });

  it('a person without a name gets one line with the no-name text (#164)', async () => {
    install();
    const host = mount('trainer', { me: me('trainer', { details: { ...details, name_he: null, name_en: null } }) });
    await flush();
    const none = host.querySelectorAll('[data-testid="account-details"] [data-testid="my-name-none"]');
    expect(none).toHaveLength(1);
    expect(none[0]!.textContent).toBe('No name yet');
    // Outside the two-column list: a row with a value and no label would shift every row after it by one cell.
    expect(host.querySelector('.account-facts [data-testid="my-name-none"]')).toBeNull();
    expect(host.querySelector('[data-testid="account-details"]')!.textContent).not.toContain('Dana Levi');
  });

  it('an email edit sends PATCH /me/details with the account version', async () => {
    const { call } = install();
    const changed = vi.fn();
    const host = mount('trainer', { me: me('trainer', { details }), onMeChanged: changed });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-email"]'), 'new@x.test');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith('patchMyDetails', { email: 'new@x.test', expected_version: 4 }, { idempotencyKey: expect.any(String) });
    expect(changed).toHaveBeenCalled();
  });

  it('an unchanged form keeps Save disabled', async () => {
    install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    const saveButton = () => host.querySelector('[data-testid="account-details-save"]') as HTMLButtonElement;
    expect(saveButton().disabled).toBe(true);
    await typeInto(host.querySelector('[data-testid="account-street"]'), 'Ibn Gabirol');
    expect(saveButton().disabled).toBe(false);
    await typeInto(host.querySelector('[data-testid="account-street"]'), 'Dizengoff');
    expect(saveButton().disabled).toBe(true);
  });

  it('an address change sends the whole address, and only the address', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-street"]'), 'Ibn Gabirol');
    await typeInto(host.querySelector('[data-testid="account-house-number"]'), '5/א');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith(
      'patchMyDetails',
      { home_address: { city_code: 5000, street: 'Ibn Gabirol', house_number: '5/א' }, expected_version: 4 },
      { idempotencyKey: expect.any(String) },
    );
  });

  it('clearing the address sends home_address: null', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    for (const id of ['account-city', 'account-street', 'account-house-number']) await typeInto(host.querySelector(`[data-testid="${id}"]`), '');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith('patchMyDetails', { home_address: null, expected_version: 4 }, { idempotencyKey: expect.any(String) });
  });

  it('a street alone says the city is required and sends nothing', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-city"]'), '');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).not.toHaveBeenCalledWith('patchMyDetails', expect.anything(), expect.anything());
    expect(host.querySelector('[data-testid="account-city"]')!.closest('.field')!.textContent).toContain('This field is required.');
  });

  it('city text typed and not picked is picked on Save when it names one city exactly', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-city"]'), 'jerusalem');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith(
      'patchMyDetails',
      { home_address: { city_code: 3000, street: 'Dizengoff', house_number: '1' }, expected_version: 4 },
      { idempotencyKey: expect.any(String) },
    );
  });

  it('on a legacy street with no city, an email change alone sends no home_address', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details: { ...details, home_address: LEGACY_ADDRESS } }) });
    await flush();
    expect((host.querySelector('[data-testid="account-street"]') as HTMLInputElement).value).toBe('Dizengoff');
    await typeInto(host.querySelector('[data-testid="account-email"]'), 'new@x.test');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith('patchMyDetails', { email: 'new@x.test', expected_version: 4 }, { idempotencyKey: expect.any(String) });
    expect(host.textContent).not.toContain('This field is required.');
  });

  it('a list that failed to load shows the network error and the address can still be cleared', async () => {
    const { call } = install();
    call.mockImplementation(async (method: string) => (method === 'localities' ? { ok: false, network: true } : { ok: true, data: { language: 'en', version: 5, updated_at: 'x' } }));
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    expect(host.textContent).toContain('No connection. Check your internet and try again.');
    for (const id of ['account-city', 'account-street', 'account-house-number']) await typeInto(host.querySelector(`[data-testid="${id}"]`), '');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).toHaveBeenCalledWith('patchMyDetails', { home_address: null, expected_version: 4 }, { idempotencyKey: expect.any(String) });
  });

  describe('the drafts follow the stored details', () => {
    let setMe: (m: Me) => void = () => {};
    let setLanguage: (l: 'he' | 'en') => void = () => {};
    /** The page with `me` held in state, so a test can change the stored details under the form like a re-read of `me` does. */
    function Harness({ first, changed }: { first: Me; changed?: () => Me | null }) {
      const [current, setCurrent] = useState(first);
      const [language, setLang] = useState<'he' | 'en'>('en');
      setMe = setCurrent;
      setLanguage = setLang;
      return (
        <Providers me={{ language, form_of_address: 'feminine' }}>
          <AccountPage
            me={current}
            branchId="b1"
            displayName="Dana Levi"
            themePreference="system"
            onThemePreferenceChange={() => {}}
            onMeChanged={() => {
              const next = changed?.() ?? null;
              if (next) setCurrent(next);
            }}
            acting={{ role: 'trainer', staffRoles: ['trainer'], setRole: () => {} }}
          />
        </Providers>
      );
    }
    const field = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
    const JERUSALEM: HomeAddress = { country: 'IL', city_code: 3000, city_he: 'ירושלים', city_en: 'Jerusalem', street: 'Ibn Gabirol', house_number: '7' };

    it('a stored address that changes shows in the fields, and an email-only save does not send the old address back', async () => {
      const { call } = install();
      const host = render(<Harness first={me('trainer', { details })} />);
      await flush();
      expect(field(host, 'account-street').value).toBe('Dizengoff');
      await act(async () => setMe(me('trainer', { details: { ...details, home_address: JERUSALEM }, account_version: 5 })));
      await flush();
      expect(field(host, 'account-city').value).toBe('Jerusalem');
      expect(field(host, 'account-street').value).toBe('Ibn Gabirol');
      expect(field(host, 'account-house-number').value).toBe('7');
      await typeInto(field(host, 'account-email'), 'new@x.test');
      await click(host.querySelector('[data-testid="account-details-save"]'));
      await flush();
      const patches = call.mock.calls.filter((c) => c[0] === 'patchMyDetails').map((c) => c[1]);
      expect(patches).toEqual([{ email: 'new@x.test', expected_version: 5 }]);
    });

    it('a city saved from another spelling shows the stored name', async () => {
      install();
      const host = render(<Harness first={me('trainer', { details })} changed={() => me('trainer', { details: { ...details, home_address: { ...ADDRESS, ...JERUSALEM, street: 'Dizengoff', house_number: '1' } }, account_version: 5 })} />);
      await flush();
      await typeInto(field(host, 'account-city'), 'JERUSALEM');
      await click(host.querySelector('[data-testid="account-details-save"]'));
      await flush();
      expect(field(host, 'account-city').value).toBe('Jerusalem');
      expect(field(host, 'account-street').value).toBe('Dizengoff');
    });

    it('a picked city shows its name in the new language after the language changes', async () => {
      install();
      const host = render(<Harness first={me('trainer', { details })} />);
      await flush();
      expect(field(host, 'account-city').value).toBe(ADDRESS.city_en);
      await act(async () => setLanguage('he'));
      await flush();
      expect(field(host, 'account-city').value).toBe(ADDRESS.city_he);
      expect(field(host, 'account-street').value).toBe('Dizengoff');
    });

    it('typing is kept when the stored details are the same and the page renders again', async () => {
      install();
      const host = render(<Harness first={me('trainer', { details })} />);
      await flush();
      await typeInto(field(host, 'account-street'), 'Ibn Gabirol');
      await typeInto(field(host, 'account-email'), 'new@x.test');
      await act(async () => setMe(me('trainer', { details: { ...details, home_address: { ...ADDRESS } }, account_version: 5 })));
      await flush();
      expect(field(host, 'account-street').value).toBe('Ibn Gabirol');
      expect(field(host, 'account-email').value).toBe('new@x.test');
    });
  });

  it('an invalid email is not sent', async () => {
    const { call } = install();
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-email"]'), 'nope');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    expect(call).not.toHaveBeenCalledWith('patchMyDetails', expect.anything(), expect.anything());
    expect(host.textContent).toContain('The email address is not valid.');
  });

  it('a version conflict reads the account again and retries once', async () => {
    const { call } = install();
    call.mockImplementation(async (method: string, ...rest: unknown[]) => {
      if (method === 'localities') return localitiesAnswer;
      if (method === 'me') return { ok: true, data: me('trainer', { details, account_version: 6 }) };
      if (method === 'myColours') return { ok: true, data: { types: [] } };
      if (method !== 'patchMyDetails') return { ok: true, data: null };
      return (rest[0] as { expected_version: number }).expected_version === 4
        ? { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }
        : { ok: true, data: { account_version: 7, details } };
    });
    const host = mount('trainer', { me: me('trainer', { details }) });
    await flush();
    await typeInto(host.querySelector('[data-testid="account-street"]'), 'Ibn Gabirol');
    await click(host.querySelector('[data-testid="account-details-save"]'));
    await flush();
    const sent = call.mock.calls.filter((c) => c[0] === 'patchMyDetails').map((c) => (c[1] as { expected_version: number }).expected_version);
    expect(sent).toEqual([4, 6]);
  });

  it('photo and certificates opens the card editor on my own card', async () => {
    const { call } = install();
    call.mockImplementation(async (method: string) =>
      method === 'localities'
        ? localitiesAnswer
        : method === 'myCard'
        ? { ok: true, data: { staff_id: 'S1', display_name: 'Dana', roles: [], bio: null, photo: null, background: null, certificates: [], social_links: [], phone: null, phone_visible: false, version: 3, media_complete: true } }
        : { ok: true, data: { types: [] } },
    );
    const host = mount('receptionist', { me: me('receptionist', { details }) });
    await flush();
    await click(buttonByText(host, 'Photo and certificates'));
    await flush();
    expect(call).toHaveBeenCalledWith('myCard', 'b1', 'receptionist');
    expect(document.body.querySelector('[data-testid="card-save"]')).not.toBeNull();
  });

  it('choosing a theme reports the preference and sign out calls the bridge', async () => {
    const { signOut } = install();
    const chosen = vi.fn();
    const host = mount('trainer', { onThemePreferenceChange: chosen });
    await flush();
    act(() => host.querySelector<HTMLElement>('[data-theme-choice="dark"]')!.click());
    expect(chosen).toHaveBeenCalledWith('dark');
    act(() => host.querySelector<HTMLElement>('[data-sign-out]')!.click());
    await flush();
    expect(signOut).toHaveBeenCalled();
  });

  it('has the privacy and terms links, in that order, before sign out', async () => {
    install();
    const host = mount('trainer');
    await flush();
    const privacy = host.querySelector<HTMLAnchorElement>('a[data-legal="privacy"]')!;
    const terms = host.querySelector<HTMLAnchorElement>('a[data-legal="terms"]')!;
    const signOut = host.querySelector('[data-sign-out]')!;
    expect(privacy.getAttribute('href')).toBe('https://bookandry.com/privacy');
    expect(terms.getAttribute('href')).toBe('https://bookandry.com/terms');
    expect(privacy.textContent).toBe('Privacy policy');
    expect(terms.textContent).toBe('Terms of use');
    expect(privacy.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(terms.compareDocumentPosition(signOut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the label of a new staff role', async () => {
    install();
    const host = mount('fitness_manager', {
      acting: { role: 'fitness_manager', staffRoles: ['fitness_manager', 'trainer'], setRole: () => {} },
    });
    await flush();
    const chips = [...host.querySelectorAll<HTMLElement>('[data-acting-role]')];
    expect(chips.map((c) => c.textContent)).toEqual(['Fitness manager', 'Trainer']);
  });

  it('role chips show only with two or more staff roles', async () => {
    install();
    const one = mount('trainer');
    await flush();
    expect(one.querySelector('[data-acting-role]')).toBeNull();
    cleanup();
    const setRole = vi.fn();
    const two = mount('trainer', { acting: { role: 'receptionist', staffRoles: ['receptionist', 'trainer'], setRole } });
    await flush();
    const chips = [...two.querySelectorAll<HTMLElement>('[data-acting-role]')];
    expect(chips.map((c) => c.dataset.actingRole)).toEqual(['receptionist', 'trainer']);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(chips[0]!.textContent).toBe('Receptionist');
    act(() => chips[1]!.click());
    expect(setRole).toHaveBeenCalledWith('trainer');
  });
});

describe('appointment colours', () => {
  it('type colours list and save', async () => {
    install();
    let violet = false;
    const call = installApi({
      myColours: () => ({
        types: [
          {
            appointment_type_id: 'T1',
            kind: 'trainer_session',
            name_he: 'אימון אישי',
            name_en: 'Personal session',
            colour: violet ? { key: 'violet', source: 'type' } : { key: 'blue', source: 'default' },
          },
        ],
      }),
      setTypeColour: () => {
        violet = true;
        return null;
      },
    });
    const host = mount('trainer');
    await flush();
    const rowOf = () => host.querySelector<HTMLElement>('[data-type-colour="T1"]');
    expect(host.textContent).toContain('Appointment colours');
    expect(rowOf()!.textContent).toContain('Personal session');
    expect(rowOf()!.textContent).toContain('Blue');
    act(() => rowOf()!.click());
    await flush();
    const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-label="Colour for this appointment type"]')!;
    expect(dialog).not.toBeNull();
    act(() => dialog.querySelector<HTMLElement>('[data-colour="violet"]')!.click());
    await flush();
    await flush();
    expect(call.mock.calls.filter((c) => c[0] === 'setTypeColour').map((c) => c.slice(1))).toEqual([['T1', 'violet']]);
    expect(call.mock.calls.filter((c) => c[0] === 'myColours').length).toBeGreaterThan(1); // the list was read again
    expect(rowOf()!.textContent).toContain('Violet');
    expect(document.querySelector('dialog[aria-label="Colour for this appointment type"]')).toBeNull();
  });
});

const CURRENT = '8642';
const NEXT = '9731';

describe('change PIN', () => {
  const mountWithPin = (extra: Record<string, unknown> = { pin_set: true }) => mount('trainer', { me: me('trainer', extra) });
  const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];
  const enter = async (host: HTMLElement, digits: string) => {
    await pasteInto(boxes(host)[0], digits);
    await flush();
  };
  /** Opens the form and types the three entries, leaving Save PIN to the test. */
  async function fill(host: HTMLElement, current = CURRENT, next = NEXT) {
    act(() => buttonByText(host, 'Change PIN')!.click());
    await flush();
    expect(boxes(host).every((b) => b.type === 'password')).toBe(true);
    await enter(host, current);
    await enter(host, next);
    await enter(host, next);
  }
  const save = async (host: HTMLElement) => {
    act(() => buttonByText(host, 'Save PIN')!.click());
    await flush();
  };

  it('change_pin_sends_the_current_and_the_new_pin_once', async () => {
    const { changePin } = install();
    const host = mountWithPin();
    await flush();
    await fill(host);
    expect(changePin).not.toHaveBeenCalled();
    await save(host);
    expect(changePin).toHaveBeenCalledTimes(1);
    expect(changePin).toHaveBeenCalledWith(CURRENT, NEXT);
    expect(boxes(host)).toHaveLength(0);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Your PIN was changed.');
  });

  it('a_wrong_current_pin_shows_the_tries_left_and_keeps_the_session', async () => {
    const { changePin, signOut } = install(async () => problem('PIN_INVALID', 401, { attemptsLeft: 3 }));
    const host = mountWithPin();
    await flush();
    await fill(host);
    await save(host);
    expect(host.textContent).toContain('Wrong PIN. 3 tries left.');
    expect(boxes(host).map((b) => b.value)).toEqual(['', '', '', '']);
    expect(host.textContent).toContain('Current PIN');
    expect(signOut).not.toHaveBeenCalled();
    changePin.mockResolvedValueOnce(problem('PIN_INVALID', 401, { attemptsLeft: 1 }));
    await enter(host, CURRENT);
    await enter(host, NEXT);
    await enter(host, NEXT);
    await save(host);
    expect(host.textContent).toContain('Wrong PIN. One try left.');
  });

  it.each([
    ['no tries left', () => problem('PIN_INVALID', 401, { attemptsLeft: 0 })],
    ['a code is required', () => problem('DESKTOP_CODE_REQUIRED', 401)],
  ])('a_locked_pin_explains_the_next_sign_in (%s)', async (_label, answer) => {
    const { signOut } = install(async () => answer());
    const host = mountWithPin();
    await flush();
    await fill(host);
    await save(host);
    expect(host.textContent).toContain('Your PIN is locked. Your next sign-in on a computer needs a WhatsApp code.');
    expect(boxes(host)).toHaveLength(0);
    expect(buttonByText(host, 'Save PIN')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('a_too_simple_new_pin_asks_for_another', async () => {
    const { changePin } = install(async () => problem('PIN_TOO_SIMPLE', 422));
    const host = mountWithPin();
    await flush();
    await fill(host, CURRENT, '1111');
    await save(host);
    expect(host.textContent).toContain('This PIN is too simple');
    expect(boxes(host).map((b) => b.value)).toEqual(['', '', '', '']);
    changePin.mockResolvedValueOnce({ ok: true, data: null });
    await enter(host, CURRENT);
    await enter(host, NEXT);
    await enter(host, NEXT);
    await save(host);
    expect(changePin).toHaveBeenCalledTimes(2);
    expect(changePin).toHaveBeenLastCalledWith(CURRENT, NEXT);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Your PIN was changed.');
  });

  it('no_change_pin_without_a_pin', async () => {
    install();
    for (const extra of [{ pin_set: false }, {}]) {
      const host = mountWithPin(extra);
      await flush();
      expect(buttonByText(host, 'Change PIN')).toBeNull();
      expect(host.textContent).not.toContain('Computer PIN');
      cleanup();
    }
  });
});
