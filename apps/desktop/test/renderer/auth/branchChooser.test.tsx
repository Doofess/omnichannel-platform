// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorMessage, formFor, t } from '@omni/strings';
import type { BranchOption } from '@omni/client-core/roles';
import { Providers } from '../../../src/renderer/app/Providers';
import { BranchChooser } from '../../../src/renderer/auth/BranchChooser';
import { buttonByText, cleanup, click, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { installAuth, problem } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

const en = { lang: 'en', form: formFor(null) } as const;
const usable = (branchId: string, nameEn: string | null, roles: BranchOption['roles'] = ['trainer']): BranchOption => ({
  branchId,
  nameHe: `${nameEn ?? 'x'} he`,
  nameEn,
  roles,
  state: 'usable',
});
const OPTIONS: BranchOption[] = [
  usable('b1', 'Landmark', ['manager', 'trainer']),
  usable('b2', 'Herzliya'),
  { branchId: 'b3', nameHe: null, nameEn: 'Haifa', roles: ['receptionist'], state: 'signed_out' },
  { branchId: 'b4', nameHe: 'חיפה', nameEn: null, roles: [], state: 'access_off' },
];

function mount(over: { preselect?: string | null; options?: BranchOption[] } = {}) {
  const fake = installAuth({}, []);
  const chosen: string[] = [];
  const signedOut: number[] = [];
  const host = render(
    <Providers me={{ language: 'en', form_of_address: null }}>
      <BranchChooser
        options={over.options ?? OPTIONS}
        preselect={over.preselect === undefined ? 'b1' : over.preselect}
        accountId="acc-1"
        onChosen={(id) => chosen.push(id)}
        onSignOut={() => signedOut.push(1)}
      />
    </Providers>,
  );
  return { host, chosen, signedOut, ...fake };
}
const row = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="branch-row-${id}"]`);

describe('branch chooser', () => {
  it('the role line of a row shows the role icons and keeps the bullet separator', async () => {
    const { host } = mount();
    await flush(2);
    const sub = row(host, 'b1')!.querySelector('.branch-row-sub')!;
    expect(sub.querySelectorAll('[data-role-word] svg')).toHaveLength(2);
    expect(sub.textContent).toBe(`${t('account.role.manager', en)} • ${t('account.role.trainer', en)}`);
  });

  it('usable rows show name and roles joined; signed-out rows the BRANCH_SIGNED_OUT text and Send code; access-off rows disabled with the access-off text', async () => {
    const { host } = mount();
    await flush(2);
    expect(host.textContent).toContain(t('branch.choose.title', en));
    expect(row(host, 'b1')?.textContent).toContain('Landmark');
    expect(row(host, 'b1')?.textContent).toContain(`${t('account.role.manager', en)} • ${t('account.role.trainer', en)}`);
    expect(row(host, 'b2')?.textContent).toContain('Herzliya');
    expect((row(host, 'b1') as HTMLButtonElement).disabled).toBe(false);
    // Signed out: the screen's text and a Send code button; the name falls back to the other language.
    expect(row(host, 'b3')?.textContent).toContain('Haifa');
    expect(row(host, 'b3')?.textContent).toContain(errorMessage('BRANCH_SIGNED_OUT', en));
    expect(buttonByText(row(host, 'b3') as HTMLElement, t('phone.send', en))).not.toBeNull();
    // Access off: a disabled row with its text, and no way to pick it.
    const off = row(host, 'b4') as HTMLButtonElement;
    expect(off.disabled).toBe(true);
    expect(off.textContent).toContain('חיפה');
    expect(off.textContent).toContain(t('auth.sessionEnded.accessOff', en));
    expect(buttonByText(off, t('phone.send', en))).toBeNull();
  });

  it('the last-used branch is preselected, else the build branch, else the first usable; Continue chooses it', async () => {
    const a = mount({ preselect: 'b2' });
    await flush(2);
    expect(row(a.host, 'b2')?.getAttribute('aria-pressed')).toBe('true');
    expect(row(a.host, 'b1')?.getAttribute('aria-pressed')).toBe('false');
    await click(buttonByText(a.host, t('common.continue', en)));
    await flush(2);
    expect(a.branch.choose).toHaveBeenCalledWith('b2');
    expect(a.chosen).toEqual(['b2']);
    cleanup();

    // No preselection given: the first usable row. A click moves the choice.
    const b = mount({ preselect: null });
    await flush(2);
    expect(row(b.host, 'b1')?.getAttribute('aria-pressed')).toBe('true');
    await click(row(b.host, 'b2'));
    expect(row(b.host, 'b2')?.getAttribute('aria-pressed')).toBe('true');
    await click(buttonByText(b.host, t('common.continue', en)));
    await flush(2);
    expect(b.branch.choose).toHaveBeenCalledWith('b2');
    expect(b.chosen).toEqual(['b2']);
  });

  it('Send code runs the quick code and then enters that branch', async () => {
    const { host, auth, branch, chosen } = mount();
    await flush(2);
    await click(buttonByText(row(host, 'b3') as HTMLElement, t('phone.send', en)));
    await flush(3);
    expect(auth.quickStart).toHaveBeenCalledWith('acc-1', 'en');
    // The code screen has no reception way out.
    expect(buttonByText(host, t('phone.deskInstead', en))).toBeNull();
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    await flush(4);
    expect(auth.quickVerify).toHaveBeenCalledWith('acc-1', 'qc-1', '123456');
    expect(branch.choose).toHaveBeenCalledWith('b3');
    expect(chosen).toEqual(['b3']);
  });

  it('a refused choice shows its error and Try again', async () => {
    const { host, branch, chosen } = mount();
    branch.choose.mockResolvedValueOnce(problem('BRANCH_SIGNED_OUT', 403));
    await flush(2);
    await click(buttonByText(host, t('common.continue', en)));
    await flush(2);
    expect(host.textContent).toContain(errorMessage('BRANCH_SIGNED_OUT', en));
    expect(chosen).toEqual([]);
    await click(buttonByText(host, t('common.retry', en)));
    await flush(2);
    expect(branch.choose).toHaveBeenCalledTimes(2);
    expect(chosen).toEqual(['b1']);
    cleanup();

    // No code in the answer: the plain load failure.
    const again = mount();
    again.branch.choose.mockResolvedValueOnce({ ok: false, network: true });
    await flush(2);
    await click(buttonByText(again.host, t('common.continue', en)));
    await flush(2);
    expect(again.host.textContent).toContain(t('auth.loadFailed', en));
    expect(buttonByText(again.host, t('common.retry', en))).not.toBeNull();
  });

  it('Sign out signs out', async () => {
    const { host, signedOut } = mount();
    await flush(2);
    await click(buttonByText(host, t('account.signOut', en)));
    expect(signedOut).toEqual([1]);
  });
});
