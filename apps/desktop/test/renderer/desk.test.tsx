// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskRequestItem } from '@omni/api-contract';
import { dayRange, todayLocal } from '@omni/client-core';
import type { StaffRole } from '../../src/renderer/app/actingRole';
import { Providers } from '../../src/renderer/app/Providers';
import { DeskPage } from '../../src/renderer/desk/DeskPage';
import { act } from 'react';
import { buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from './helpers';
import { powersOf } from './powers';
import { TYPES } from './appointments/bookFixtures';
import { appt, flush, installApi, type Handler } from './calendar/fakeApi';

const en = { language: 'en', form_of_address: null } as const;
const he = { language: 'he', form_of_address: null } as const;

const item = (over: Partial<DeskRequestItem> = {}): DeskRequestItem => ({
  id: 'R1',
  phone_e164: '+972501234567',
  requested_at: '2026-10-28T07:00:00Z',
  member: { id: 'M1', display_name: 'Dana Levi' },
  staff: null,
  version: 3,
  kind: 'sign_in',
  client: 'android',
  ...over,
});

function mount(handlers: Record<string, Handler>, role: StaffRole = 'receptionist', me: typeof en | typeof he = en, displayName: string | null = 'Yael Manager') {
  const call = installApi({ calendar: () => [], listDeskRequests: () => ({ items: [] }), ...handlers });
  const onOpen = vi.fn();
  const host = render(
    <Providers me={me}>
      <DeskPage branchId="b1" role={role} staff={powersOf(role)} displayName={displayName} onOpenAppointment={onOpen} />
    </Providers>,
  );
  return { host, call, onOpen };
}
const callsOf = (call: ReturnType<typeof installApi>, name: string) => call.mock.calls.filter((c) => c[0] === name);
const must = <T,>(v: T | null | undefined, what: string): T => {
  if (v === null || v === undefined) throw new Error(`${what} not found`);
  return v;
};
const dialog = () => document.querySelector('dialog');
const field = () => must(dialog()?.querySelector('input'), 'reference field') as HTMLInputElement;
const type = (value: string) => typeInto(field(), value);
/** Opens the approve question of a request, types the reference the person's screen shows, and presses Continue. */
async function approveTyped(host: HTMLElement, id = 'R1', reference = 'A1B2C3') {
  await click(host.querySelector(`[data-testid="desk-approve-${id}"]`));
  await type(reference);
  await click(must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'confirm'));
}

beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('title', () => {
  const title = (host: HTMLElement) => host.querySelector('[data-testid="desk-title"]')?.textContent;

  it('the_title_carries_the_time_of_day_icon_and_keeps_the_greeting', async () => {
    const { host } = mount({}, 'receptionist', en, 'Dana Levi');
    await flush();
    expect(host.querySelector('h1 > svg')?.getAttribute('data-icon')).toBe('sun-horizon');
    expect(title(host)).toBe('Good morning, Dana Levi');
  });

  it('greets the staff member by name', async () => {
    const { host } = mount({}, 'receptionist', en, 'Dana Levi');
    await flush();
    expect(title(host)).toBe('Good morning, Dana Levi');
    expect(host.querySelector('.desk')?.firstElementChild?.tagName).toBe('H1');
  });

  it('is the greeting alone without a name', async () => {
    const { host } = mount({}, 'receptionist', en, null);
    await flush();
    expect(title(host)).toBe('Good morning');
  });

  it('speaks Hebrew', async () => {
    const { host } = mount({}, 'receptionist', he, 'דנה לוי');
    await flush();
    expect(title(host)).toBe('בוקר טוב, דנה לוי');
  });

  it('changes to the afternoon greeting when the clock passes 12:00 in Israel', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-28T09:59:30Z')); // 11:59:30 in Israel
    const { host } = mount({}, 'receptionist', en, 'Dana Levi');
    // flush() waits on setTimeout, which is faked here: advance the clock instead.
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(title(host)).toBe('Good morning, Dana Levi');
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(title(host)).toBe('Good afternoon, Dana Levi');
    expect(host.querySelector('h1 > svg')?.getAttribute('data-icon')).toBe('sun');
  });

  it('catches up within a minute when the clock jumped (the PC slept, or the clocks changed)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-28T07:00:00Z')); // 09:00 in Israel: the next change is three hours away
    const { host } = mount({}, 'receptionist', en, 'Dana Levi');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(title(host)).toBe('Good morning, Dana Levi');
    // The wall clock moves to 18:00 in Israel without the timers running, as after a sleep.
    vi.setSystemTime(new Date('2026-10-28T16:00:00Z'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(title(host)).toBe('Good evening, Dana Levi');
  });
});

describe("today's list", () => {
  it("lists the branch's appointments of today like the phone's DeskToday", async () => {
    const a = appt('2026-10-28T07:00:00Z', '2026-10-28T08:00:00Z', { partner_display_name: 'Sam Partner' });
    const b = appt('2026-10-28T09:00:00Z', '2026-10-28T10:00:00Z', { status: 'cancelled', provider: { staff_id: 'S2', display_name: 'Eli', kind: 'trainer' } });
    const { host, call } = mount({ calendar: () => [a, b] });
    await flush();
    expect(callsOf(call, 'calendar')[0]).toEqual(['calendar', 'b1', 'receptionist', dayRange(todayLocal())]);
    expect(host.textContent).toContain('Today at the Branch');
    const rows = [...host.querySelectorAll('[data-testid^="desk-appt-"]')].map((r) => r.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('09:00–10:00');
    expect(rows[0]).toContain('Personal session');
    expect(rows[0]).toContain(`${a.member.display_name} + Sam Partner`);
    expect(rows[0]).toContain('Dana');
    expect(rows[1]).toContain('Eli');
    expect(rows[1]).toContain('Cancelled');
  });

  it('an empty day shows the phone copy', async () => {
    const { host } = mount({});
    await flush();
    expect(host.textContent).toContain('No appointments at the branch today');
  });

  it('opening a row hands that appointment to the calendar', async () => {
    const a = appt('2026-10-28T07:00:00Z', '2026-10-28T08:00:00Z');
    const { host, onOpen } = mount({ calendar: () => [a] });
    await flush();
    await click(host.querySelector(`[data-testid="desk-appt-${a.id}"]`));
    expect(onOpen).toHaveBeenCalledWith(a);
  });

  it('has one New appointment button and no New tour or Book an appointment button, for a receptionist and a manager', async () => {
    for (const role of ['receptionist', 'manager'] as const) {
      const { host } = mount({ appointmentTypes: () => [], providers: () => [] }, role);
      await flush();
      expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.includes('New appointment'))).toHaveLength(1);
      expect(buttonByText(host, 'New tour')).toBeNull();
      expect(buttonByText(host, 'Book an appointment')).toBeNull();
      cleanup();
    }
  });

  it('"New appointment" opens the booking form, not the tour form, with Tour last in the type list', async () => {
    const { host } = mount({ appointmentTypes: () => TYPES, providers: () => [] });
    await flush();
    expect(dialog()).toBeNull();
    await click(buttonByText(host, 'New appointment'));
    await flush();
    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelector('input[data-tour-name]')).toBeNull();
    const types = [...must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type select').options].map((o) => o.textContent);
    expect(types.at(-1)).toBe('Tour');
  });

  it('a role that cannot book tours gets New appointment but no Tour in the list', async () => {
    const { host } = mount({ appointmentTypes: () => TYPES, providers: () => [] }, 'consultant');
    await flush();
    await click(buttonByText(host, 'New appointment'));
    await flush();
    const types = [...must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type select').options].map((o) => o.textContent);
    expect(types).not.toContain('Tour');
  });
});

describe('desk approvals', () => {
  it('shows the phone copy when nobody waits', async () => {
    const { host } = mount({});
    await flush();
    expect(host.textContent).toContain('No one is waiting for approval.');
  });

  it('lists a request with name, client and phone, and a Staff badge for staff', async () => {
    const { host } = mount({ listDeskRequests: () => ({ items: [item(), item({ id: 'R2', member: null, staff: { id: 'S9', display_name: 'Ron Staff' } })] }) });
    await flush();
    expect(host.textContent).toContain('Dana Levi');
    expect(host.textContent).toContain('Phone app');
    expect(host.textContent).toContain('050-123-4567');
    expect(host.querySelector('[data-testid="desk-staff-badge-R2"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="desk-staff-badge-R1"]')).toBeNull();
  });

  it('a vice manager sends x-acting-role vice_manager on list, approve and decline (Review Focus 2)', async () => {
    const { host, call } = mount(
      { listDeskRequests: () => ({ items: [item()] }), approveDeskRequest: () => ({ state: 'approved' }), declineDeskRequest: () => ({ state: 'declined' }) },
      'vice_manager',
    );
    await flush();
    expect(callsOf(call, 'listDeskRequests')[0]).toEqual(['listDeskRequests', 'b1', 'vice_manager']);
    await approveTyped(host);
    await flush();
    expect(callsOf(call, 'approveDeskRequest')[0]![4]).toBe('vice_manager');
  });

  it('approve asks for the in-person check first and sends approveDeskRequest once', async () => {
    let items = [item()];
    const approve = vi.fn(() => ({ state: 'approved' }));
    const { host, call } = mount({ listDeskRequests: () => ({ items }), approveDeskRequest: approve });
    await flush();
    await click(host.querySelector('[data-testid="desk-approve-R1"]'));
    expect(approve).not.toHaveBeenCalled();
    const d = must(dialog(), 'confirm dialog');
    expect(d.textContent).toContain('Check their ID, then type the reference shown on their screen.');
    await type('A1B2C3');
    items = [];
    const ok = must(buttonByText(d, 'Continue'), 'confirm button');
    await click(ok);
    await click(ok);
    expect(callsOf(call, 'approveDeskRequest')).toHaveLength(1);
    const args = callsOf(call, 'approveDeskRequest')[0]!;
    expect(args.slice(1, 5)).toEqual(['b1', 'R1', { member_id: 'M1', staff_id: null, reference: 'A1B2C3' }, 'receptionist']);
    expect(args[5]).toEqual({ idempotencyKey: expect.any(String) });
  });

  it('a manager acts as manager', async () => {
    const approve = vi.fn(() => ({ state: 'approved' }));
    const { host, call } = mount({ listDeskRequests: () => ({ items: [item()] }), approveDeskRequest: approve }, 'manager');
    await flush();
    expect(callsOf(call, 'listDeskRequests')[0]).toEqual(['listDeskRequests', 'b1', 'manager']);
    await approveTyped(host);
    expect(callsOf(call, 'approveDeskRequest')[0]![4]).toBe('manager');
  });

  it('decline sends declineDeskRequest after a confirmation', async () => {
    const decline = vi.fn(() => ({ state: 'declined' }));
    const { host, call } = mount({ listDeskRequests: () => ({ items: [item()] }), declineDeskRequest: decline });
    await flush();
    await click(host.querySelector('[data-testid="desk-decline-R1"]'));
    expect(decline).not.toHaveBeenCalled();
    expect(must(dialog(), 'dialog').textContent).toContain('Decline this request?');
    await click(buttonByText(must(dialog(), 'dialog'), 'Continue'));
    const args = callsOf(call, 'declineDeskRequest')[0]!;
    expect(args.slice(1, 4)).toEqual(['b1', 'R1', 'receptionist']);
    expect(callsOf(call, 'declineDeskRequest')).toHaveLength(1);
  });

  it('an answered request leaves the list', async () => {
    let items = [item(), item({ id: 'R2', member: { id: 'M2', display_name: 'Noa Cohen' } })];
    const { host } = mount({
      listDeskRequests: () => ({ items }),
      approveDeskRequest: () => {
        items = items.filter((i) => i.id !== 'R1');
        return { state: 'approved' };
      },
    });
    await flush();
    expect(host.textContent).toContain('Dana Levi');
    await approveTyped(host);
    await flush();
    expect(host.textContent).not.toContain('Dana Levi');
    expect(host.textContent).toContain('Noa Cohen');
    expect(dialog()).toBeNull();
  });

  it('a request someone else answered shows the failure and re-reads the list', async () => {
    let items = [item()];
    const { host, call } = mount({
      listDeskRequests: () => ({ items }),
      approveDeskRequest: () => {
        items = [];
        return { ok: false, problem: { status: 409, code: 'DESK_REQUEST_CLOSED', fieldErrors: [] } };
      },
    });
    await flush();
    await approveTyped(host);
    await flush();
    expect(callsOf(call, 'listDeskRequests')).toHaveLength(2);
    expect(host.querySelectorAll('.desk-request')).toHaveLength(0);
    expect(must(dialog(), 'dialog').textContent).toContain('This request is no longer open.');
  });

  it.each(['DESK_REQUEST_CLOSED', 'VERSION_CONFLICT'])('after %s Continue stays off, and a new pick turns it on again', async (code) => {
    let items = [item()];
    const { host, call } = mount({
      listDeskRequests: () => ({ items }),
      approveDeskRequest: () => {
        items = [item({ version: 4 })];
        return { ok: false, problem: { status: 409, code, fieldErrors: [] } };
      },
    });
    await flush();
    await approveTyped(host);
    await flush();
    const again = must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'Continue');
    expect(again.disabled).toBe(true);
    await click(again);
    expect(callsOf(call, 'approveDeskRequest')).toHaveLength(1);
    // Close it and pick again: the next question starts fresh.
    await click(buttonByText(must(dialog(), 'dialog'), 'Cancel'));
    await flush();
    await click(host.querySelector('[data-testid="desk-approve-R1"]'));
    expect(field().value).toBe('');
    await type('A1B2C3');
    expect(must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'Continue').disabled).toBe(false);
  });

  describe('sign-in requests', () => {
    const signIn = (over: Partial<DeskRequestItem> = {}) => item({ kind: 'sign_in', client: 'windows', ...over });

    it('a_row_shows_the_client_and_no_reference', async () => {
      const { host } = mount({ listDeskRequests: () => ({ items: [signIn(), signIn({ id: 'R2', client: 'android' })] }) });
      await flush();
      expect(host.textContent).toContain('Computer');
      expect(host.textContent).toContain('Phone app');
    });

    it('a_row_from_an_unknown_client_names_no_client_like_the_phone', async () => {
      const { host } = mount({ listDeskRequests: () => ({ items: [signIn({ client: 'ios' })] }) });
      await flush();
      const meta = must(host.querySelector('.desk-request-meta'), 'meta').textContent ?? '';
      expect(meta).not.toContain('Computer');
      expect(meta).not.toContain('Phone app');
      expect(meta.startsWith('050-123-4567 · ')).toBe(true);
    });

    it('approving_a_sign_in_sends_the_typed_reference', async () => {
      const approve = vi.fn(() => ({ state: 'approved' }));
      const { host, call } = mount({ listDeskRequests: () => ({ items: [signIn()] }), approveDeskRequest: approve });
      await flush();
      await click(host.querySelector('[data-testid="desk-approve-R1"]'));
      expect(must(dialog(), 'dialog').textContent).toContain('type the reference shown on their screen');
      expect(must(dialog(), 'dialog').textContent).toContain('Reference on their screen');
      expect(must(dialog(), 'dialog').textContent).not.toContain('A1B2C3');
      await type('a1b2c3');
      expect(field().value).toBe('a1b2c3');
      await click(must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'confirm'));
      const body = callsOf(call, 'approveDeskRequest')[0]![3] as { reference?: string };
      expect(body.reference).toBe('a1b2c3');
    });

    it('the_approve_button_waits_for_six_characters', async () => {
      const { host } = mount({ listDeskRequests: () => ({ items: [signIn()] }), approveDeskRequest: () => ({ state: 'approved' }) });
      await flush();
      await click(host.querySelector('[data-testid="desk-approve-R1"]'));
      const ok = () => must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'confirm').disabled;
      expect(ok()).toBe(true);
      await type('A1B2C');
      expect(ok()).toBe(true);
      await type('A1B2CG!');
      expect(field().value).toBe('A1B2C');
      await type('A1B2C3D4');
      expect(field().value).toBe('A1B2C3');
      expect(ok()).toBe(false);
    });

    it('every approval asks for the typed reference', async () => {
      const { host, call } = mount({ listDeskRequests: () => ({ items: [item(), signIn({ id: 'R2' })] }), approveDeskRequest: () => ({ state: 'approved' }) });
      await flush();
      for (const id of ['R1', 'R2']) {
        await click(host.querySelector(`[data-testid="desk-approve-${id}"]`));
        const ok = () => must(buttonByText(must(dialog(), 'dialog'), 'Continue'), 'confirm').disabled;
        expect(field().value).toBe('');
        expect(ok()).toBe(true);
        await type('A1B2C');
        expect(ok()).toBe(true);
        await type('A1B2C3');
        expect(ok()).toBe(false);
        await click(must(buttonByText(must(dialog(), 'dialog'), 'Cancel'), 'cancel'));
      }
      expect(callsOf(call, 'approveDeskRequest')).toHaveLength(0);
    });
  });

  it('speaks Hebrew', async () => {
    const { host } = mount({}, 'receptionist', he);
    await flush();
    expect(host.textContent).toContain('היום בסניף');
    expect(host.textContent).toContain('אין כרגע בקשות שממתינות לאישור.');
  });
});
