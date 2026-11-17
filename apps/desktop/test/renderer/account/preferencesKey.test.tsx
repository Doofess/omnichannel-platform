import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@omni/api-contract';
import { AccountPage } from '../../../src/renderer/account/AccountPage';
import { Providers } from '../../../src/renderer/app/Providers';
import { cleanup, click, flush, render, stubMatchMedia } from '../helpers';

// The preferences write follows useSubmit's rule: after an answer that may be lost (answerMayBeLost) the same body keeps
// its Idempotency-Key; a different body, or any other answer, gets a new one.
const me = {
  account_id: 'acc1',
  account_version: 4,
  language: 'en',
  form_of_address: 'feminine',
  profile_completion_required: false,
  verified_phone_e164: '+972501234567',
  branches: [{ branch_id: 'b1', staff_roles: ['trainer'] }],
  capabilities: [],
  passkey_enrollment_available: false,
} as unknown as Me;

const meAt = (account_version: number): Me => ({ ...me, account_version });
const bad = (status: number, code: string) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const saved = { ok: true, data: { language: 'en', version: 5, updated_at: 'x' } };

/**
 * The account page with `patchPreferences` answering `answers` in turn (the last one repeats); returns the keys it was sent under.
 * `onMeChanged` behaves like App's refetch: it reads the account version `reads.version` answers (null = the read failed and
 * keeps the old Me) and the page gets that Me as its prop.
 */
function mount(answers: unknown[], readVersion: number | null = 5) {
  let n = 0;
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const reads = { version: readVersion, count: 0 };
  const call = vi.fn(async (method: string, ..._rest: unknown[]) => (method === 'patchPreferences' ? answers[Math.min(n++, answers.length - 1)] : { ok: true, data: [] }));
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    api: { call },
    settings: { idleMinutes: vi.fn(async () => ({ ok: true, data: 15 })), setIdleMinutes: vi.fn() },
    auth: { signOut: vi.fn() },
  };
  function Page() {
    const [current, setCurrent] = useState<Me>(me);
    const refetch = async () => {
      reads.count += 1;
      if (reads.version !== null) setCurrent(meAt(reads.version));
      return reads.version === null ? current : meAt(reads.version);
    };
    return (
      <AccountPage
        me={current}
        branchId="b1"
        displayName={null}
        themePreference="system"
        onThemePreferenceChange={() => {}}
        onMeChanged={refetch}
        acting={{ role: 'trainer', staffRoles: ['trainer'], setRole: () => {} }}
      />
    );
  }
  const host = render(
    <QueryClientProvider client={queryClient}>
      <Providers me={{ language: 'en', form_of_address: 'feminine' }}>
        <Page />
      </Providers>
    </QueryClientProvider>,
  );
  const choose = async (form: string) => {
    await flush();
    await click(host.querySelector(`[data-form="${form}"]`));
    await flush();
  };
  const patches = () => call.mock.calls.filter((c) => c[0] === 'patchPreferences');
  const keys = () => patches().map((c) => (c[2] as { idempotencyKey: string }).idempotencyKey);
  const bodies = () => patches().map((c) => c[1]);
  const alerts = () => host.querySelectorAll('[role="alert"]').length;
  const chooseLanguage = async (lang: string) => {
    await flush();
    await click(host.querySelector(`[data-language="${lang}"]`));
    await flush();
  };
  return { choose, chooseLanguage, invalidate, keys, bodies, reads, alerts };
}

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

describe('the preferences idempotency key', () => {
  it('stays the same when the same change is sent again after a 502', async () => {
    const { choose, keys, bodies } = mount([bad(502, 'BAD_GATEWAY'), saved]);
    await choose('masculine');
    await choose('masculine');
    expect(bodies()).toEqual([
      { form_of_address: 'masculine', expected_version: 4 },
      { form_of_address: 'masculine', expected_version: 4 },
    ]);
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('is new for the automatic retry after a VERSION_CONFLICT', async () => {
    const { choose, keys } = mount([bad(409, 'VERSION_CONFLICT'), saved]);
    await choose('masculine');
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('is new for a different change', async () => {
    const { choose, keys } = mount([bad(502, 'BAD_GATEWAY'), saved]);
    await choose('masculine');
    await choose('prefer_not_to_say');
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).not.toBe(keys()[0]);
  });
});

describe('the preferences write after a VERSION_CONFLICT whose re-read did not bring a newer version', () => {
  it('sends one write and shows the conflict error when the read answers the refused version', async () => {
    const { choose, bodies, alerts, reads } = mount([bad(409, 'VERSION_CONFLICT'), saved], 4);
    await choose('masculine');
    expect(bodies()).toEqual([{ form_of_address: 'masculine', expected_version: 4 }]);
    expect(reads.count).toBe(1);
    expect(alerts()).toBe(1);
  });

  it('sends nothing on the next press while the read still answers the refused version', async () => {
    const { choose, bodies, alerts, reads } = mount([bad(409, 'VERSION_CONFLICT'), saved], 4);
    await choose('masculine');
    await choose('masculine');
    expect(bodies()).toHaveLength(1);
    expect(reads.count).toBe(2);
    expect(alerts()).toBe(1);
  });

  it('sends the newer version once the read supplies it', async () => {
    const { choose, bodies, alerts, reads } = mount([bad(409, 'VERSION_CONFLICT'), saved], 4);
    await choose('masculine');
    reads.version = 6;
    await choose('masculine');
    expect(bodies()).toEqual([
      { form_of_address: 'masculine', expected_version: 4 },
      { form_of_address: 'masculine', expected_version: 6 },
    ]);
    expect(alerts()).toBe(0);
  });

  it('keeps blocking when the read failed and the page still has the refused version', async () => {
    const { choose, bodies, reads } = mount([bad(409, 'VERSION_CONFLICT'), saved], null);
    await choose('masculine');
    await choose('masculine');
    expect(bodies()).toHaveLength(1);
    expect(reads.count).toBe(2);
  });

  it('blocks the second refused version when the automatic retry conflicts too', async () => {
    const { choose, bodies, alerts, reads } = mount([bad(409, 'VERSION_CONFLICT'), bad(409, 'VERSION_CONFLICT'), saved], 5);
    await choose('masculine');
    expect(bodies().map((b) => (b as { expected_version: number }).expected_version)).toEqual([4, 5]);
    expect(alerts()).toBe(1);
    await choose('masculine');
    expect(bodies()).toHaveLength(2);
    reads.version = 6;
    await choose('masculine');
    expect(bodies().map((b) => (b as { expected_version: number }).expected_version)).toEqual([4, 5, 6]);
  });
});

describe('language change', () => {
  it('a language change refetches lists', async () => {
    const { chooseLanguage, invalidate } = mount([saved]);
    await chooseLanguage('he');
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('a form-of-address change does not', async () => {
    const { choose, invalidate } = mount([saved]);
    await choose('masculine');
    expect(invalidate).not.toHaveBeenCalled();
  });
});
