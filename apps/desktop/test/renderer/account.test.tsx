import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@omni/api-contract';
import { Providers } from '../../src/renderer/app/Providers';
import { AccountPage } from '../../src/renderer/account/AccountPage';
import { cleanup, render, stubMatchMedia } from './helpers';
import { installApi } from './calendar/fakeApi';

const me = (role: string): Me =>
  ({
    account_id: 'acc1',
    account_version: 4,
    language: 'en',
    form_of_address: 'feminine',
    profile_completion_required: false,
    phone_verification_required: false,
    verified_phone_e164: '+972501234567',
    desk_verification: null,
    branches: [{ branch_id: 'b1', staff_roles: [role] }],
    capabilities: [],
    passkey_enrollment_available: false,
  }) as unknown as Me;

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function install() {
  const setIdleMinutes = vi.fn(async (n: number) => ({ ok: true, data: n }));
  const call = vi.fn(async () => ({ ok: true, data: { language: 'en', version: 5, updated_at: 'x' } }));
  const signOut = vi.fn(async () => ({ ok: true, data: null }));
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    api: { call },
    settings: { idleMinutes: vi.fn(async () => ({ ok: true, data: 15 })), setIdleMinutes },
    auth: { signOut },
  };
  return { setIdleMinutes, call, signOut };
}

function mount(role: string, extra: Partial<Parameters<typeof AccountPage>[0]> = {}) {
  return render(
    <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
      <AccountPage
        me={me(role)}
        branchId="b1"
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

  it('a form-of-address change patches preferences with the account version', async () => {
    const { call } = install();
    const changed = vi.fn();
    const host = mount('trainer', { onMeChanged: changed });
    await flush();
    act(() => host.querySelector<HTMLElement>('[data-form="masculine"]')!.click());
    await flush();
    expect(call).toHaveBeenCalledWith(
      'patchPreferences',
      { form_of_address: 'masculine', expected_version: 4 },
      { idempotencyKey: expect.any(String) },
    );
    expect(changed).toHaveBeenCalled();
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
