import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { Shell } from '../../../src/renderer/app/Shell';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';
import { appt, flush } from '../calendar/fakeApi';
import {
  bookCalls,
  booked,
  clickColumn,
  dialogOf,
  en,
  installBookApi,
  member,
  mountCalendar,
  must,
  pickMember,
  problem,
} from './bookFixtures';

const NINE = (9 - START_HOUR) * PX_PER_HOUR;
const chipTexts = (d: HTMLElement) => [...d.querySelectorAll<HTMLElement>('[data-type]')].map((b) => b.textContent);

beforeEach(() => {
  stubMatchMedia(() => false);
  // The clock: Tuesday 20 Oct 2026, so the week of 26 Oct is in the future. Only Date is faked; timers stay real.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const openFromButton = async (host: HTMLElement) => {
  await click(must(buttonByText(host, 'New appointment'), 'New appointment button'));
  return must(dialogOf(host), 'book dialog');
};
const confirmBook = (host: HTMLElement) =>
  click(must(buttonByText(must(dialogOf(host), 'book dialog'), 'Confirm booking'), 'book button'));

describe('book dialog', () => {
  it('New appointment opens the dialog blank', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    expect(dialogOf(host)).toBeNull();
    const d = await openFromButton(host);
    expect(d.querySelector<HTMLInputElement>('[role="combobox"]')!.value).toBe('');
    expect(d.querySelectorAll('[data-time][aria-pressed="true"]')).toHaveLength(0);
    expect(must(buttonByText(d, 'Confirm booking'), 'book button').disabled).toBe(true);
  });

  it('a click at the 09:00 line of 26 Oct opens the dialog with date 26 Oct and 09:00 picked, provider = the filter provider', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const select = must(host.querySelector<HTMLSelectElement>('[data-testid="provider-filter"]'), 'provider filter');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'S2');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    const d = must(dialogOf(host), 'book dialog');
    await flush();
    expect(d.querySelector('[data-provider="S2"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(d.querySelector('[data-provider="S1"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(d.querySelector('.week-day[data-day="2026-10-26"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(d.querySelector('[data-time="2026-10-26T07:00:00Z"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('a click on an appointment block opens its details, not the dialog; times outside 06:00-23:00 cannot be hit', async () => {
    installBookApi({ calendar: () => [appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z')] });
    const host = mountCalendar();
    await flush();
    await click(must(host.querySelector('[data-appt]'), 'appointment block'));
    expect(host.querySelector('[data-testid="detail-pane"]')).not.toBeNull();
    expect(dialogOf(host)).toBeNull();
    await clickColumn(host, '2026-10-26', -4);
    await clickColumn(host, '2026-10-26', 17 * PX_PER_HOUR);
    expect(dialogOf(host)).toBeNull();
    await clickColumn(host, '2026-10-26', 17 * PX_PER_HOUR - 1);
    expect(dialogOf(host)).not.toBeNull();
  });

  it('Enter on the focusable empty-slot layer opens the dialog at the chosen half hour', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const layer = must(host.querySelector<HTMLElement>('[data-slot-layer="2026-10-26"]'), 'slot layer');
    expect(layer.tabIndex).toBe(0);
    const key = (k: string) =>
      act(async () => void layer.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    await key('ArrowDown'); // from the first cursor (09:00) to 09:30
    await key('Enter');
    await flush();
    const d = must(dialogOf(host), 'book dialog');
    expect(d.querySelector('[data-time="2026-10-26T07:30:00Z"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it("a trainer's dialog locks the provider to their own staff_id and offers only trainer-session types", async () => {
    const call = installBookApi({ book: () => booked() });
    const host = mountCalendar({ roles: ['trainer'], ownStaffId: 'S1' });
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    const d = must(dialogOf(host), 'book dialog');
    await flush();
    expect(chipTexts(d)).toEqual(['Personal session', 'Couples session']);
    expect(d.querySelectorAll('[data-provider]')).toHaveLength(0);
    expect(d.textContent).toContain('Dana Trainer');
    expect(call.mock.calls.some((c) => c[0] === 'providers')).toBe(false);
    await pickMember(host);
    await confirmBook(host);
    expect(bookCalls(call)).toHaveLength(1);
    expect((bookCalls(call)[0]![2] as { provider_staff_id: string }).provider_staff_id).toBe('S1');
  });

  it('a receptionist sees only consultant meeting types', async () => {
    installBookApi();
    const host = mountCalendar({ roles: ['receptionist'] });
    await flush();
    const d = await openFromButton(host);
    await flush();
    expect(d.textContent).toContain('Counselling meeting');
    expect(d.textContent).not.toContain('Personal session');
    expect(d.textContent).not.toContain('Couples session');
    expect([...d.querySelectorAll('[data-provider]')].map((b) => b.textContent)).toEqual(['Noa Consultant', 'Eli C']);
  });

  it('book sends BookBody with starts_at 2026-10-26T07:00:00Z', async () => {
    const call = installBookApi({ book: () => booked() });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await pickMember(host);
    await confirmBook(host);
    expect(bookCalls(call)).toHaveLength(1);
    const [branch, body, role, m] = bookCalls(call)[0]!.slice(1) as [string, Record<string, unknown>, string, { idempotencyKey: string }];
    expect(branch).toBe('b1');
    expect(role).toBe('manager');
    expect(body).toEqual({ member_id: 'M1', provider_staff_id: 'S1', appointment_type_id: 'T1', starts_at: '2026-10-26T07:00:00Z' });
    expect(m.idempotencyKey).toMatch(/[0-9a-f-]{36}/);
  });

  it('MEMBER_OVERLAP_CONFIRMATION_REQUIRED opens OverlapDialog and confirming resends with overlap_confirmation', async () => {
    let n = 0;
    const call = installBookApi({
      book: () =>
        ++n === 1
          ? problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
              overlapConfirmation: 'tok-1',
              conflicts: [{ appointment_id: 'X', starts_at: '2026-10-26T07:30:00Z', ends_at: '2026-10-26T08:30:00Z' }],
            })
          : booked(),
    });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await pickMember(host);
    await confirmBook(host);
    const o = must(dialogOf(host, 'There is already an appointment at this time'), 'overlap dialog');
    expect(o.textContent).toContain('09:30–10:30');
    await click(must(buttonByText(o, 'Book anyway'), 'confirm'));
    expect(bookCalls(call)).toHaveLength(2);
    expect(bookCalls(call)[1]![2]).toMatchObject({ overlap_confirmation: 'tok-1', member_id: 'M1' });
    expect(dialogOf(host)).toBeNull();
  });

  describe('funding problems', () => {
    it('offer the override to a manager, with a required reason', async () => {
      let n = 0;
      const call = installBookApi({ book: () => (++n === 1 ? problem('NO_CREDIT') : booked()) });
      const host = mountCalendar();
      await flush();
      await clickColumn(host, '2026-10-26', NINE);
      await flush();
      await pickMember(host);
      await confirmBook(host);
      const form = must(dialogOf(host), 'book dialog');
      expect(form.textContent).toContain('No workouts left');
      await click(must(buttonByText(form, 'Book without a package workout'), 'override button'));
      const o = must(dialogOf(host, 'Book without a package workout'), 'override dialog');
      await click(must(buttonByText(o, 'Confirm booking'), 'override confirm'));
      expect(o.textContent).toContain('Please write a reason');
      expect(bookCalls(call)).toHaveLength(1);
      const area = must(o.querySelector('textarea'), 'reason');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, '  Freebie from the desk  ');
        area.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click(must(buttonByText(o, 'Confirm booking'), 'override confirm'));
      expect(bookCalls(call)).toHaveLength(2);
      expect(bookCalls(call)[1]![2]).toMatchObject({ credit_override: { reason: 'Freebie from the desk' } });
      expect(dialogOf(host)).toBeNull();
    });

    it('do not offer the override to a receptionist', async () => {
      const call = installBookApi({ book: () => problem('NO_CREDIT') });
      const host = mountCalendar({ roles: ['receptionist'] });
      await flush();
      const d = await openFromButton(host);
      await flush();
      await pickMember(host);
      await click(must(d.querySelector('[data-time]'), 'a free time'));
      await confirmBook(host);
      expect(bookCalls(call)).toHaveLength(1);
      expect(d.textContent).toContain('No counselling sessions left');
      expect(buttonByText(d, 'Book without a package workout')).toBeNull();
    });
  });

  it('CONSULTANT_CONFIRMATION_REQUIRED names the assigned consultant and resends with other_consultant_confirmed', async () => {
    let n = 0;
    const call = installBookApi({
      members: () => ({ data: [member({ assigned_consultant: { staff_id: 'C9', display_name: 'Eli C' } })], next_cursor: null }),
      book: () =>
        ++n === 1
          ? problem('CONSULTANT_CONFIRMATION_REQUIRED', { assignedConsultant: { staff_id: 'C9', display_name: 'Eli C' } })
          : booked(),
    });
    const host = mountCalendar({ roles: ['receptionist'] });
    await flush();
    const d = await openFromButton(host);
    await flush();
    await pickMember(host);
    // The member's own consultant (Eli C) is offered first; the receptionist picks another one.
    expect(d.querySelector('[data-provider="C9"]')?.getAttribute('aria-pressed')).toBe('true');
    await click(must(d.querySelector('[data-provider="C1"]'), 'other consultant chip'));
    await click(must(d.querySelector('[data-time]'), 'a free time'));
    await confirmBook(host);
    const o = must(dialogOf(host, 'Not the regular consultant'), 'other consultant dialog');
    expect(o.textContent).toContain('Eli C');
    expect(o.textContent).toContain('Noa Consultant');
    await click(must(buttonByText(o, 'Book anyway'), 'confirm'));
    expect(bookCalls(call)).toHaveLength(2);
    expect(bookCalls(call)[1]![2]).toMatchObject({ other_consultant_confirmed: true, provider_staff_id: 'C1' });
  });

  it('two fast confirms book once', async () => {
    let release!: (v: unknown) => void;
    let n = 0;
    const call = installBookApi({
      book: () =>
        ++n === 1
          ? problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
              overlapConfirmation: 'tok',
              conflicts: [{ starts_at: '2026-10-26T07:00:00Z', ends_at: '2026-10-26T08:00:00Z' }],
            })
          : new Promise((r) => (release = r)),
    });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await pickMember(host);
    // Two presses of the book button in one tick send one write.
    const bookButton = must(buttonByText(must(dialogOf(host), 'book dialog'), 'Confirm booking'), 'book button');
    await act(async () => {
      bookButton.click();
      bookButton.click();
    });
    await flush();
    expect(bookCalls(call)).toHaveLength(1);
    const o = must(dialogOf(host, 'There is already an appointment at this time'), 'overlap dialog');
    const confirm = must(buttonByText(o, 'Book anyway'), 'confirm');
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await flush();
    expect(bookCalls(call)).toHaveLength(2);
    release(booked());
    await flush();
  });

  it("success closes, reloads the calendar and opens the new appointment's details", async () => {
    const call = installBookApi({ book: () => booked('A77') });
    const host = mountCalendar();
    await flush();
    const loads = () => call.mock.calls.filter((c) => c[0] === 'calendar').length;
    const before = loads();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await pickMember(host);
    await confirmBook(host);
    await flush();
    expect(dialogOf(host)).toBeNull();
    expect(loads()).toBeGreaterThan(before);
    const pane = must(host.querySelector('[data-testid="detail-pane"]'), 'detail pane');
    expect(pane.textContent).toContain('Dana Levi');
    expect(call.mock.calls.some((c) => c[0] === 'appointment' && c[2] === 'A77')).toBe(true);
  });

  it('the session ending while the dialog is open unmounts it and book is not called again', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release!: (v: unknown) => void;
    let n = 0;
    const call = installBookApi({
      book: () => (++n === 1 ? new Promise((r) => (release = r)) : booked()),
    });
    let setSignedIn!: (v: boolean) => void;
    function Harness() {
      const [on, set] = useState(true);
      setSignedIn = set;
      return on ? (
        <Providers me={en}>
          <Shell section="calendar" onSection={() => {}}>
            <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-25" />
          </Shell>
        </Providers>
      ) : null;
    }
    const host = render(<Harness />);
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await pickMember(host);
    await confirmBook(host); // the first write is in flight
    expect(bookCalls(call)).toHaveLength(1);
    await act(async () => setSignedIn(false)); // the session ends: Shell and the dialog go
    expect(host.querySelector('dialog')).toBeNull();
    // The in-flight answer arrives late and asks for a confirmation: nothing is resent.
    release(problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', { overlapConfirmation: 'tok', conflicts: [] }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(bookCalls(call)).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
