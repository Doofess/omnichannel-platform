// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { Pending } from '../../../src/renderer/auth/Pending';
import { cleanup, flush, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { branchLink, installAuth } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

async function mount(link: string | null | 'fail') {
  installAuth();
  const read = branchLink(link);
  const host = render(
    <Providers>
      <Pending />
    </Providers>,
  );
  await flush(5);
  return { host, read };
}

describe('pending admission', () => {
  it('the_branch_whatsapp_button_shows_the_link_from_the_public_branch_read', async () => {
    const { host, read } = await mount('https://wa.me/972501234567');
    expect(read).toHaveBeenCalledWith('publicBranch', 'b1');
    const link = host.querySelector<HTMLAnchorElement>('.auth-actions a.btn-secondary');
    expect(link?.getAttribute('href')).toBe('https://wa.me/972501234567');
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it('no_whatsapp_button_and_no_error_when_the_branch_read_fails', async () => {
    const { host } = await mount('fail');
    expect(host.querySelector('.auth-actions a')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
