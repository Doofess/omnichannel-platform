import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { InboxPage } from '../../src/renderer/inbox/InboxPage';
import { cleanup, render, stubMatchMedia } from './helpers';

const note = (id: string, read: string | null, at: string) => ({
  id,
  kind: 'appointment_created',
  title: `Title ${id}`,
  body: `Body ${id}`,
  target: { kind: 'appointment', id: `a-${id}` },
  created_at: at,
  read_at: read,
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function install(items: ReturnType<typeof note>[]) {
  const call = vi.fn(async (method: string, ...args: unknown[]) => {
    if (method === 'notifications') return { ok: true, data: { data: items, page: { has_more: false, next_cursor: null } } };
    if (method === 'notification') return { ok: true, data: items.find((i) => i.id === args[2]) ?? null };
    if (method === 'markNotificationRead') return { ok: true, data: { id: args[2], read_at: '2026-10-28T12:00:00Z' } };
    return { ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } };
  });
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    api: { call },
  };
  return call;
}

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

describe('inbox page', () => {
  it('the_title_carries_the_notifications_icon_D437', async () => {
    install([note('n1', null, '2026-10-28T10:00:00Z')]);
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <InboxPage branchId="b1" role="manager" onUnreadChange={() => {}} />
      </Providers>,
    );
    await flush();
    expect(host.querySelector('h1 > svg[data-icon="bell"]')).not.toBeNull();
  });

  it('opening an item marks it read', async () => {
    const call = install([note('n1', null, '2026-10-28T10:00:00Z'), note('n2', null, '2026-10-28T09:00:00Z')]);
    const unread: number[] = [];
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <InboxPage branchId="b1" role="manager" onUnreadChange={(n) => unread.push(n)} />
      </Providers>,
    );
    await flush();
    expect(unread.at(-1)).toBe(2);
    expect(host.textContent).toContain('Title n1');
    act(() => host.querySelector<HTMLElement>('[data-notification="n1"]')!.click());
    await flush();
    expect(call).toHaveBeenCalledWith('markNotificationRead', 'b1', 'manager', 'n1', { idempotencyKey: expect.any(String) });
    expect(unread.at(-1)).toBe(1);
    expect(host.textContent).toContain('Body n1');
  });

  it('an already read item is not marked again', async () => {
    const call = install([note('n1', '2026-10-28T10:30:00Z', '2026-10-28T10:00:00Z')]);
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <InboxPage branchId="b1" role="manager" />
      </Providers>,
    );
    await flush();
    act(() => host.querySelector<HTMLElement>('[data-notification="n1"]')!.click());
    await flush();
    expect(call.mock.calls.some((c) => c[0] === 'markNotificationRead')).toBe(false);
  });

  it('openId from a Windows notification opens that item', async () => {
    const call = install([note('n9', null, '2026-10-28T10:00:00Z')]);
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <InboxPage branchId="b1" role="manager" openId="n9" />
      </Providers>,
    );
    await flush();
    expect(host.querySelector('[data-detail="n9"]')).not.toBeNull();
    expect(call).toHaveBeenCalledWith('markNotificationRead', 'b1', 'manager', 'n9', { idempotencyKey: expect.any(String) });
  });

  it('a staff contact notice (kind account, target staff) shows like any other and opens nothing', async () => {
    const staffNote = { ...note('n7', null, '2026-10-28T10:00:00Z'), kind: 'account', target: { kind: 'staff', id: 's1' } };
    install([staffNote]);
    const open = vi.fn();
    const openRequest = vi.fn();
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <InboxPage branchId="b1" role="manager" onOpenTarget={open} onOpenRequest={openRequest} />
      </Providers>,
    );
    await flush();
    expect(host.textContent).toContain('Title n7');
    act(() => host.querySelector<HTMLElement>('[data-notification="n7"]')!.click());
    await flush();
    expect(host.querySelector('[data-detail="n7"]')).not.toBeNull();
    expect(host.textContent).toContain('Body n7');
    expect(host.querySelector('[data-detail="n7"] button')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(openRequest).not.toHaveBeenCalled();
  });
});
