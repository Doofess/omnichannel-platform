import { powersOf } from '../powers';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { Shell } from '../../../src/renderer/app/Shell';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { buttonByText, cleanup, click, expectNotStarred, expectStarred, render, stubMatchMedia } from '../helpers';
import { appt, flush } from '../calendar/fakeApi';
import {
  bookCalls,
  booked,
  chooseTypeAndStaff,
  clickColumn,
  dialogOf,
  en,
  installBookApi,
  member,
  mountCalendar,
  must,
  pickMember,
  PROVIDERS,
  problem,
  selectOption,
} from './bookFixtures';

const NINE = (9 - START_HOUR) * PX_PER_HOUR;
const optionTexts = (d: HTMLElement, testId: string) =>
  [...must(d.querySelector<HTMLSelectElement>(`[data-testid="${testId}"]`), testId).options].map((o) => o.textContent);
const valueOf = (d: HTMLElement, testId: string) => must(d.querySelector<HTMLSelectElement>(`[data-testid="${testId}"]`), testId).value;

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
  it('the_new_appointment_button_opens_with_both_selects_empty', async () => {
    const call = installBookApi();
    const host = mountCalendar();
    await flush();
    expect(dialogOf(host)).toBeNull();
    const d = await openFromButton(host);
    await flush();
    expect(valueOf(d, 'book-type')).toBe('');
    expect(valueOf(d, 'book-staff')).toBe('');
    expect(optionTexts(d, 'book-type')).toEqual(['Choose', 'Personal session', 'Couples session', 'Counselling meeting', 'Tour']);
    expect(d.querySelector('[role="combobox"]')).toBeNull();
    expect(d.querySelector('[data-time]')).toBeNull();
    expect(call.mock.calls.some((c) => c[0] === 'availability')).toBe(false);
    expect(must(buttonByText(d, 'Confirm booking'), 'book button').disabled).toBe(true);
  });

  it('the_required_fields_carry_the_red_star', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    const sel = (id: string) => must(d.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`), id);
    expectStarred(sel('book-type'));
    expectNotStarred(sel('book-staff'));
    await selectOption(sel('book-type'), 'T1');
    expectStarred(sel('book-staff'));
    await selectOption(sel('book-staff'), 'S1');
    await flush();
    expect(must(d.querySelector('.member-search label'), 'member label').querySelector('.field-required')).not.toBeNull();
    expect(must(d.querySelector('.time-picker .week-title'), 'time title').querySelector('.field-required')).not.toBeNull();
    // The live region holds the week text only: the star sits beside it, outside, so a week change does not announce it.
    const title = must(d.querySelector('.time-picker .week-title'), 'time title');
    expect(title.hasAttribute('aria-live')).toBe(false);
    const live = must(title.querySelector('[aria-live="polite"]'), 'live week');
    expect(live.querySelector('.field-required')).toBeNull();
    expect(live.textContent!.trim()).not.toBe('');
    expect(live.textContent).not.toContain('Required');
    expect(live.parentElement).toBe(title);
  });

  it('staff_is_disabled_until_a_type_is_chosen', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    expect(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff').disabled).toBe(true);
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T1');
    expect(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff').disabled).toBe(false);
  });

  it('choosing_a_type_lists_only_its_staff', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T1');
    expect(optionTexts(d, 'book-staff')).toEqual(['Choose', 'Dana Trainer', 'Eli Trainer']);
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T2');
    expect(optionTexts(d, 'book-staff')).toEqual(['Choose', 'Noa Consultant', 'Eli C']);
  });

  it('a_type_nobody_gives_leaves_staff_disabled_and_empty', async () => {
    installBookApi({ providers: () => PROVIDERS.filter((p) => p.id !== 'C1' && p.id !== 'C9') });
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T2');
    const staff = must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff');
    expect(staff.disabled).toBe(true);
    expect(staff.value).toBe('');
    expect(d.querySelector('[data-time]')).toBeNull();
  });

  it('a_type_change_keeps_staff_who_give_both_and_clears_the_rest', async () => {
    installBookApi({
      providers: () => [...PROVIDERS, { id: 'B1', display_name: 'Bo Both', provider_profiles: [...PROVIDERS[0]!.provider_profiles, ...PROVIDERS[2]!.provider_profiles] } as never],
    });
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    const typeSelect = must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type');
    await selectOption(typeSelect, 'T1');
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff'), 'B1');
    await selectOption(typeSelect, 'T2');
    expect(valueOf(d, 'book-staff')).toBe('B1');
    await selectOption(typeSelect, 'T1');
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff'), 'S1');
    await selectOption(typeSelect, 'T2');
    expect(valueOf(d, 'book-staff')).toBe('');
  });

  it('a_type_change_drops_the_chosen_time', async () => {
    const call = installBookApi({ book: () => booked() });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
    const d = must(dialogOf(host), 'book dialog');
    expect(d.querySelector('[data-time="2026-10-26T07:00:00Z"]')?.getAttribute('aria-pressed')).toBe('true');
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T3');
    expect(d.querySelectorAll('[data-time][aria-pressed="true"]')).toHaveLength(0);
    await pickMember(host);
    expect(must(buttonByText(d, 'Confirm booking'), 'book button').disabled).toBe(true);
    expect(bookCalls(call)).toHaveLength(0);
  });

  it('member_search_and_times_appear_after_both_are_chosen', async () => {
    installBookApi();
    const host = mountCalendar();
    await flush();
    const d = await openFromButton(host);
    await flush();
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T1');
    expect(d.querySelector('[role="combobox"]')).toBeNull();
    await selectOption(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff'), 'S1');
    expect(d.querySelector('[role="combobox"]')).not.toBeNull();
    await flush();
    expect(d.querySelector('[data-time]')).not.toBeNull();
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
    expect(valueOf(d, 'book-type')).toBe('T1');
    expect(valueOf(d, 'book-staff')).toBe('S2');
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
    await chooseTypeAndStaff(host, 'T1', 'S1');
    expect(d.querySelector('[data-time="2026-10-26T07:30:00Z"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it("a trainer's dialog locks the provider to their own staff_id and offers only trainer-session types", async () => {
    const call = installBookApi({ book: () => booked() });
    const host = mountCalendar({ roles: ['trainer'], ownStaffId: 'S1' });
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    const d = must(dialogOf(host), 'book dialog');
    await flush();
    // The trainer picks the member first (D472): no type step until a linked member is chosen.
    expect(d.querySelector('[data-testid="book-type"]')).toBeNull();
    expect(d.querySelector('[data-testid="book-staff"]')).toBeNull();
    expect(d.textContent).toContain('Dana Trainer');
    expect(call.mock.calls.some((c) => c[0] === 'providers')).toBe(false);
    await pickMember(host);
    expect(d.querySelector('[data-testid="book-type"]')).toBeNull();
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
    expect(valueOf(d, 'book-type')).toBe('T2');
    expect(optionTexts(d, 'book-staff')).toEqual(['Choose', 'Noa Consultant', 'Eli C']);
  });

  it('book sends BookBody with starts_at 2026-10-26T07:00:00Z', async () => {
    const call = installBookApi({ book: () => booked() });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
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
    await chooseTypeAndStaff(host, 'T1', 'S1');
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
    it('a manager at zero credit sees NO_CREDIT, no override button, and no credit_override is ever sent', async () => {
      const call = installBookApi({ book: () => problem('NO_CREDIT') });
      const host = mountCalendar();
      await flush();
      await clickColumn(host, '2026-10-26', NINE);
      await flush();
      await chooseTypeAndStaff(host, 'T1', 'S1');
      await pickMember(host);
      await confirmBook(host);
      const form = must(dialogOf(host), 'book dialog');
      expect(form.textContent).toContain('No sessions left');
      expect(buttonByText(form, 'Book without a package workout')).toBeNull();
      expect(bookCalls(call)).toHaveLength(1);
      expect(JSON.stringify(bookCalls(call)[0]![2])).not.toContain('credit_override');
    });

    it('do not offer the override to a receptionist', async () => {
      const call = installBookApi({ book: () => problem('NO_CREDIT') });
      const host = mountCalendar({ roles: ['receptionist'] });
      await flush();
      const d = await openFromButton(host);
      await flush();
      await chooseTypeAndStaff(host, 'T2', 'C1');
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
    // The receptionist picks a consultant who is not the member's own (Eli C).
    await chooseTypeAndStaff(host, 'T2', 'C1');
    await pickMember(host);
    expect(valueOf(d, 'book-staff')).toBe('C1');
    await click(must(d.querySelector('[data-time]'), 'a free time'));
    await confirmBook(host);
    const o = must(dialogOf(host, 'Not the Regular Consultant'), 'other consultant dialog');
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
    await chooseTypeAndStaff(host, 'T1', 'S1');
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
    await chooseTypeAndStaff(host, 'T1', 'S1');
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
            <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-25" staff={powersOf('manager')} />
          </Shell>
        </Providers>
      ) : null;
    }
    const host = render(<Harness />);
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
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
