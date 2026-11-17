// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { useBranchWhatsApp } from '../../../src/renderer/auth/useBranchWhatsApp';
import { cleanup, flush, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { branchLink, installAuth } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

function Probe({ branchId }: { branchId: string }) {
  const link = useBranchWhatsApp(branchId);
  return <output data-testid="link">{link === null ? 'none' : link}</output>;
}

async function mount(link: string | null | 'fail', branchId = 'b1') {
  installAuth();
  const call = branchLink(link);
  const host = render(
    <Providers>
      <Probe branchId={branchId} />
    </Providers>,
  );
  const shown = () => host.querySelector('[data-testid="link"]')!.textContent;
  return { host, call, shown };
}

describe('useBranchWhatsApp', () => {
  it('returns the link the public branch read gives', async () => {
    const { call, shown } = await mount('https://wa.me/972501234567');
    await flush(5);
    expect(call).toHaveBeenCalledWith('publicBranch', 'b1');
    expect(shown()).toBe('https://wa.me/972501234567');
  });

  it('is null while the read is still going', async () => {
    installAuth();
    (window as unknown as { desktop: { api: { call: unknown } } }).desktop.api = { call: vi.fn(() => new Promise(() => {})) };
    const host = render(
      <Providers>
        <Probe branchId="b1" />
      </Providers>,
    );
    await flush(5);
    expect(host.querySelector('[data-testid="link"]')!.textContent).toBe('none');
  });

  it('is null when the read fails', async () => {
    const { shown } = await mount('fail');
    await flush(5);
    expect(shown()).toBe('none');
  });

  it('is null when the read rejects', async () => {
    installAuth();
    (window as unknown as { desktop: { api: { call: unknown } } }).desktop.api = { call: vi.fn().mockRejectedValue(new Error('boom')) };
    const host = render(
      <Providers>
        <Probe branchId="b1" />
      </Providers>,
    );
    await flush(5);
    expect(host.querySelector('[data-testid="link"]')!.textContent).toBe('none');
  });

  it('is null when the branch has no link', async () => {
    const { shown } = await mount(null);
    await flush(5);
    expect(shown()).toBe('none');
  });

  it('is null for a link that is not https', async () => {
    for (const bad of ['http://wa.me/972501234567', 'javascript:alert(1)', 'wa.me/972501234567', '']) {
      cleanup();
      const { shown } = await mount(bad);
      await flush(5);
      expect(shown(), bad).toBe('none');
    }
  });

  it('is null, and reads nothing, for an empty branch id', async () => {
    const { call, shown } = await mount('https://wa.me/972501234567', '');
    await flush(5);
    expect(call).not.toHaveBeenCalled();
    expect(shown()).toBe('none');
  });
});
