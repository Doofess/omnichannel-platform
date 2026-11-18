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
  it('the waiting screen has no WhatsApp link', async () => {
    const { host } = await mount('https://wa.me/972501234567');
    expect(host.querySelector('a[href^="https://wa.me"], a[href*="whatsapp"]')).toBeNull();
    expect(host.querySelector('.auth-actions a')).toBeNull();
  });
});
