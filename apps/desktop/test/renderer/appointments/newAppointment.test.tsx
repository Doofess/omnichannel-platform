// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { Providers } from '../../../src/renderer/app/Providers';
import { NewAppointmentDialog, type NewAppointmentDialogProps } from '../../../src/renderer/appointments/NewAppointmentDialog';
import { cleanup, expectNotStarred, render, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { chooseTypeAndStaff, dialogOf, en, installBookApi, member, must, problem, selectOption, TYPES } from './bookFixtures';

const GIVERS = [{ staff_id: 'R1', display_name: 'Rina', free: true }];
const api = (handlers: Parameters<typeof installBookApi>[0] = {}) => installBookApi({ tourGivers: () => GIVERS, ...handlers });

function mountDialog(over: Partial<NewAppointmentDialogProps> & { role?: 'manager' | 'receptionist' | 'consultant' } = {}) {
  const role = over.role ?? 'manager';
  const props = { onClose: vi.fn(), onBooked: vi.fn(), onTourDone: vi.fn() };
  const host = render(
    <Providers me={en}>
      <NewAppointmentDialog
        branchId="b1"
        role={role}
        staff={powersOf(role)}
        ownStaffId="S1"
        initial={{ date: Temporal.PlainDate.from('2026-10-26') }}
        {...props}
        {...over}
      />
    </Providers>,
  );
  return { host, ...props, ...over };
}

const typeOptions = (host: ParentNode) =>
  [...must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type select').options].map((o) => o.textContent);

beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the new appointment dialog', () => {
  it('tour_is_listed_for_a_receptionist_and_not_for_a_consultant', async () => {
    api();
    const reception = mountDialog({ role: 'receptionist' });
    await flush();
    expect(typeOptions(reception.host)).toContain('Tour');
    expect(typeOptions(reception.host).at(-1)).toBe('Tour');
    cleanup();
    api();
    const consultant = mountDialog({ role: 'consultant' });
    await flush();
    expect(typeOptions(consultant.host)).not.toContain('Tour');
  });

  it('choosing_tour_shows_the_tour_form_on_the_same_day', async () => {
    api();
    const { host } = mountDialog();
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
    await selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'tour');
    await flush();
    expect(dialogOf(host)).toBeNull();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    expect(host.querySelectorAll('dialog')).toHaveLength(1);
    expect(must(tour.querySelector<HTMLInputElement>('input[type="date"]'), 'date').value).toBe('2026-10-26');
    expect(must(tour.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('tour');
  });

  it('the_type_select_of_the_tour_form_has_no_star', async () => {
    api();
    const { host } = mountDialog();
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
    await selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'tour');
    await flush();
    expectNotStarred(must(must(dialogOf(host, 'New tour'), 'tour dialog').querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'));
  });

  it('choosing_a_session_in_the_tour_form_shows_the_booking_form_on_it', async () => {
    api();
    const { host } = mountDialog({ start: 'tour' });
    await flush();
    await flush();
    await selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T3');
    await flush();
    expect(dialogOf(host, 'New tour')).toBeNull();
    const book = must(dialogOf(host), 'book dialog');
    expect(host.querySelectorAll('dialog')).toHaveLength(1);
    expect(must(book.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('T3');
    expect(book.querySelector('[data-testid="book-staff"]')).not.toBeNull();
  });

  it('closing_from_either_closes_the_dialog_once', async () => {
    api();
    const { host, onClose } = mountDialog();
    await flush();
    const pick = (id: string) => selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), id);
    await pick('tour');
    await flush();
    await pick('T1');
    await flush();
    await pick('tour');
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    expect(host.querySelectorAll('dialog')).toHaveLength(1);
    tour.dispatchEvent(new Event('close'));
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a_tour_start_opens_on_tour_with_the_named_giver', async () => {
    api();
    const { host } = mountDialog({ role: 'manager', start: 'tour', tourGiverId: 'R1' });
    await flush();
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    expect(must(tour.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('tour');
    expect(must(tour.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver').value).toBe('R1');
  });

  it('a_preset_member_name_is_shown_before_the_choices', async () => {
    api();
    const { host } = mountDialog({ initial: undefined, member: member({ assigned_trainer: null, assigned_consultant: null }) });
    await flush();
    const d = must(dialogOf(host), 'book dialog');
    expect(d.textContent).toContain('Dana Levi');
    expect(d.querySelector('[role="combobox"]')).toBeNull();
    expect(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('');
  });

  it('a_preset_member_with_a_trainer_starts_on_a_session_with_them', async () => {
    api();
    const { host } = mountDialog({ initial: undefined, member: member() });
    await flush();
    const d = must(dialogOf(host), 'book dialog');
    expect(must(d.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('T1');
    expect(must(d.querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff').value).toBe('S1');
    expect(d.querySelector('[role="combobox"]')).not.toBeNull();
  });

  it('a_trainer_sees_no_staff_select', async () => {
    api();
    const { host } = mountDialog({ role: 'trainer' as never, initial: undefined });
    await flush();
    const d = must(dialogOf(host), 'book dialog');
    expect(d.querySelector('[data-testid="book-staff"]')).toBeNull();
    expect(d.textContent).toContain('Dana Trainer');
  });

  it('a_form_opened_for_a_member_offers_no_tour', async () => {
    api();
    const blank = mountDialog({ role: 'manager' });
    await flush();
    expect(typeOptions(blank.host)).toContain('Tour');
    cleanup();
    api();
    // A tour is for a guest: the member page's form has no Tour entry to drop the member with.
    const forMember = mountDialog({ role: 'manager', initial: undefined, member: member() });
    await flush();
    expect(typeOptions(forMember.host)).not.toContain('Tour');
  });

  it('the_types_are_read_once_when_tour_follows_the_booking_form', async () => {
    const types = vi.fn(() => TYPES);
    api({ appointmentTypes: types as never });
    const { host } = mountDialog();
    await flush();
    await selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'tour');
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    // The list the booking form read is handed over: the type field is a select at once, with no second read.
    expect(must(tour.querySelector('[data-testid="book-type"]'), 'type field').tagName).toBe('SELECT');
    expect(types).toHaveBeenCalledTimes(1);
  });

  it('givers_that_cannot_be_read_are_said_and_book_waits', async () => {
    api({ tourGivers: () => problem('SERVER') as never });
    const { host } = mountDialog({ role: 'manager', start: 'tour' });
    await flush();
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    expect(tour.querySelector('[role="alert"]')).not.toBeNull();
    const book = must([...tour.querySelectorAll('button')].find((b) => b.textContent === 'Book tour'), 'book button');
    expect(book.disabled).toBe(true);
  });

  it('a_new_tour_with_no_giver_to_choose_shows_the_empty_staff_field', async () => {
    api({ tourGivers: () => [] });
    const { host } = mountDialog({ role: 'manager', start: 'tour' });
    await flush();
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    // The field Book waits for is on show, empty and disabled, as on the phone: not a form with nothing missing.
    const giver = must(tour.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver');
    expect(giver.disabled).toBe(true);
    expect(giver.value).toBe('');
    expect(giver.selectedOptions[0]?.textContent).toBe('Choose');
    expect(tour.querySelector('[role="alert"]')).toBeNull();
  });

  it('a_session_type_chosen_with_the_date_cleared_still_shows_the_booking_form', async () => {
    api();
    const { host } = mountDialog({ start: 'tour' });
    await flush();
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    const date = must(tour.querySelector<HTMLInputElement>('input[type="date"]'), 'date');
    // React tracks the input's value: set it through the native setter, then tell React.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(date, '');
    date.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(date.value).toBe('');
    await selectOption(must(host.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'T3');
    await flush();
    const book = must(dialogOf(host), 'book dialog');
    expect(must(book.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type').value).toBe('T3');
  });

  it('types_that_cannot_be_read_leave_tour_fixed', async () => {
    api({ appointmentTypes: () => problem('SERVER') as never });
    const { host } = mountDialog({ start: 'tour' });
    await flush();
    await flush();
    const tour = must(dialogOf(host, 'New tour'), 'tour dialog');
    const field = must(tour.querySelector('[data-testid="book-type"]'), 'type field');
    expect(field.tagName).not.toBe('SELECT');
    expect(field.textContent).toBe('Tour');
  });
});
