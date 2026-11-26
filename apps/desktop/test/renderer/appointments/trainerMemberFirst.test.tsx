// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { Member } from '@omni/api-contract';
import { errorMessage } from '@omni/strings';
import { Providers } from '../../../src/renderer/app/Providers';
import { NewAppointmentDialog, type NewAppointmentDialogProps } from '../../../src/renderer/appointments/NewAppointmentDialog';
import { buttonByText, cleanup, click, expectStarred, render, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { dialogOf, en, installBookApi, member, must, pickMember, selectOption } from './bookFixtures';

const credit = (available: number) => ({ available, expired_unused: 0, override_consumptions: 0, bought: available > 0 });
const linked = (over: Partial<Member> = {}) =>
  member({ id: 'M2', display_name: 'Dana Linked', couple_id: 'K1', couples_credit: credit(2), partner: { member_id: 'M3', display_name: 'Partner P', couples_available: 3 } as never, ...over });

function mountDialog(role: 'trainer' | 'manager', over: Partial<NewAppointmentDialogProps> = {}) {
  return render(
    <Providers me={en}>
      <NewAppointmentDialog
        branchId="b1"
        role={role}
        staff={powersOf(role)}
        ownStaffId="S1"
        initial={{ date: Temporal.PlainDate.from('2026-10-26') }}
        onClose={vi.fn()}
        onBooked={vi.fn()}
        onTourDone={vi.fn()}
        {...over}
      />
    </Providers>,
  );
}

const dlg = (host: HTMLElement) => must(dialogOf(host), 'book dialog');
const typeSelect = (host: HTMLElement) => dlg(host).querySelector<HTMLSelectElement>('[data-testid="book-type"]');
const options = (host: HTMLElement) => [...must(typeSelect(host), 'type select').options];
const rows = (host: HTMLElement) => [...dlg(host).querySelectorAll<HTMLElement>('[role="option"]')];
const times = (host: HTMLElement) => dlg(host).querySelectorAll('[data-time]');
const confirm = (host: HTMLElement) => must(buttonByText(dlg(host), 'Confirm booking'), 'confirm');
const focusSearch = async (host: HTMLElement) => {
  await act(async () => {
    must(dlg(host).querySelector<HTMLInputElement>('[role="combobox"]'), 'search').focus();
  });
  await flush();
};
function listShown(host: HTMLElement): boolean {
  const list = dlg(host).querySelector<HTMLElement>('ul.member-list');
  return list !== null && !list.hidden;
}
const membersQueries = (call: ReturnType<typeof vi.fn>) => call.mock.calls.filter((c) => c[0] === 'members').map((c) => c[3] as Record<string, unknown>);

beforeEach(() => {
  stubMatchMedia(() => false);
  // jsdom has no showModal, and it will not focus anything inside a dialog that is not open.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the trainer member-first form', () => {
  it('a_trainer_sees_the_member_list_on_opening_before_typing_and_no_type_select', async () => {
    const call = installBookApi();
    const host = mountDialog('trainer');
    await flush();
    expect(membersQueries(call)[0]).toEqual({ assigned_trainer_id: 'S1', with_workouts: true });
    expect(listShown(host)).toBe(true);
    expect(rows(host).map((r) => r.textContent)).toEqual([expect.stringContaining('Dana Levi')]);
    expect(typeSelect(host)).toBeNull();
  });

  it('an_empty_list_shows_the_hint_on_opening', async () => {
    installBookApi({ members: () => ({ data: [], next_cursor: null, }) });
    const host = mountDialog('trainer');
    await flush();
    expect(listShown(host)).toBe(true);
    const empty = must(dlg(host).querySelector('.member-empty'), 'empty');
    expect(empty.textContent).toContain('No results.');
    expect(empty.textContent).toContain('Only trainees with sessions left are listed.');
  });

  it('an_inactive_trainee_with_workouts_is_listed_greyed_and_cannot_be_picked', async () => {
    installBookApi({ members: () => ({ data: [member({ active: false })], next_cursor: null }) });
    const host = mountDialog('trainer');
    await flush();
    await focusSearch(host);
    const [row] = rows(host);
    expect(row!.getAttribute('aria-disabled')).toBe('true');
    expect(row!.textContent).toContain('Inactive');
    await click(row);
    expect(row!.getAttribute('aria-selected')).toBe('false');
    expect(times(host).length).toBe(0);
    expect(typeSelect(host)).toBeNull();
  });

  it('an_unlinked_trainee_gets_no_type_select_and_the_times', async () => {
    const call = installBookApi();
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host);
    expect(typeSelect(host)).toBeNull();
    expect(call.mock.calls.some((c) => c[0] === 'availability')).toBe(true);
    expect(times(host).length).toBeGreaterThan(0);
  });

  it('the_member_and_time_are_starred_and_a_single_type_has_no_star', async () => {
    installBookApi();
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host);
    expect(must(dlg(host).querySelector('.member-search label'), 'member label').querySelector('.field-required')).not.toBeNull();
    expect(must(dlg(host).querySelector('.time-picker .week-title'), 'time title').querySelector('.field-required')).not.toBeNull();
    expect(dlg(host).querySelector('.book-meta .field-required')).toBeNull();
  });

  it('a_linked_trainee_gets_a_starred_type_select', async () => {
    installBookApi({ members: () => ({ data: [linked({ couples_credit: credit(0) })], next_cursor: null }) });
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host, 'Dana Linked');
    expectStarred(must(typeSelect(host), 'type select'));
  });

  it('a_linked_trainee_at_zero_couples_gets_the_session_chosen_and_couples_disabled', async () => {
    const call = installBookApi({ members: () => ({ data: [linked({ couples_credit: credit(0) })], next_cursor: null }) });
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host, 'Dana Linked');
    expect(typeSelect(host)!.value).toBe('T1');
    const couples = options(host).find((o) => o.value === 'T3')!;
    expect(couples.disabled).toBe(true);
    expect(couples.textContent).toContain('Couples sessions left: 0');
    expect(options(host).find((o) => o.value === 'T1')!.disabled).toBe(false);
    expect(call.mock.calls.some((c) => c[0] === 'availability')).toBe(true);
  });

  it('a_linked_trainee_whose_partner_is_at_zero_gets_the_session_chosen_and_couples_disabled_with_the_partner_reason', async () => {
    installBookApi({
      members: () => ({ data: [linked({ partner: { member_id: 'M3', display_name: 'Partner P', couples_available: 0 } as never })], next_cursor: null }),
    });
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host, 'Dana Linked');
    expect(typeSelect(host)!.value).toBe('T1');
    const couples = options(host).find((o) => o.value === 'T3')!;
    expect(couples.disabled).toBe(true);
    expect(couples.textContent).toContain('Their partner has no couples sessions left.');
  });

  it('a_linked_trainee_with_both_usable_gets_no_type_chosen_and_no_times', async () => {
    const call = installBookApi({ members: () => ({ data: [linked()], next_cursor: null }) });
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host, 'Dana Linked');
    expect(typeSelect(host)!.value).toBe('');
    expect(options(host).every((o) => o.value === '' || !o.disabled)).toBe(true);
    expect(times(host).length).toBe(0);
    expect(call.mock.calls.some((c) => c[0] === 'availability')).toBe(false);
    expect(confirm(host).disabled).toBe(true);
  });

  it('changing_the_member_clears_type_and_time', async () => {
    installBookApi({ members: () => ({ data: [member(), linked()], next_cursor: null }) });
    const host = mountDialog('trainer');
    await flush();
    await pickMember(host, 'Dana Levi');
    await click(must(dlg(host).querySelector('[data-time]'), 'a time'));
    expect(confirm(host).disabled).toBe(false);
    await pickMember(host, 'Dana Linked');
    expect(typeSelect(host)!.value).toBe('');
    expect(times(host).length).toBe(0);
    expect(confirm(host).disabled).toBe(true);
    await selectOption(typeSelect(host)!, 'T3');
    expect(times(host).length).toBeGreaterThan(0);
    expect(confirm(host).disabled).toBe(true);
  });

  it('a_member_page_trainee_with_nothing_usable_shows_NO_CREDIT_and_cannot_book', async () => {
    const call = installBookApi();
    const host = mountDialog('trainer', { initial: undefined, member: linked({ credit: credit(0), couples_credit: credit(0) }) });
    await flush();
    expect(options(host).filter((o) => o.value !== '').every((o) => o.disabled)).toBe(true);
    expect(dlg(host).textContent).toContain('No sessions left. Please contact reception.');
    expect(call.mock.calls.some((c) => c[0] === 'availability')).toBe(false);
    expect(confirm(host).disabled).toBe(true);
  });

  it('a_member_page_trainee_with_only_expired_workouts_shows_the_expired_package_text', async () => {
    installBookApi();
    const host = mountDialog('trainer', {
      initial: undefined,
      member: linked({ credit: { available: 0, expired_unused: 2, override_consumptions: 0, bought: true }, couples_credit: credit(0) }),
    });
    await flush();
    expect(dlg(host).textContent).toContain(errorMessage('PACKAGE_EXPIRED', { lang: 'en', form: 'slash' }));
    expect(dlg(host).textContent).not.toContain('No sessions left. Please contact reception.');
    expect(confirm(host).disabled).toBe(true);
  });

  it('a_member_page_trainee_with_nothing_usable_shows_no_empty_list_line', async () => {
    installBookApi({ members: () => ({ data: [], next_cursor: null }) });
    const host = mountDialog('trainer', { initial: undefined, member: linked({ credit: credit(0), couples_credit: credit(0) }) });
    await flush();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });
    await flush();
    expect(dlg(host).textContent).not.toContain('No results.');
    expect(dlg(host).textContent).not.toContain('Only trainees with sessions left are listed.');
    expect(dlg(host).textContent).toContain('No sessions left. Please contact reception.');
  });
});

describe('couples greying for other staff', () => {
  it('a_manager_couples_search_greys_unlinked_zero_couples_and_partner_zero_members', async () => {
    const data = [
      member({ id: 'U', display_name: 'Una Unlinked' }),
      linked({ id: 'Z', display_name: 'Zed Zero', couples_credit: credit(0) }),
      linked({ id: 'P', display_name: 'Pia Partner', partner: { member_id: 'M3', display_name: 'X', couples_available: 0 } as never }),
      linked({ id: 'OK', display_name: 'Ora Ok' }),
    ];
    installBookApi({ members: () => ({ data, next_cursor: null }) });
    const host = mountDialog('manager', { initial: undefined });
    await flush();
    await selectOption(must(typeSelect(host), 'type'), 'T3');
    await selectOption(must(dlg(host).querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff'), 'S1');
    const input = must(dlg(host).querySelector<HTMLInputElement>('[role="combobox"]'), 'search');
    const { typeInto } = await import('../helpers');
    await typeInto(input, 'o');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });
    await flush();
    const byName = (n: string) => must(rows(host).find((r) => r.textContent?.includes(n)), n);
    expect(byName('Una').getAttribute('aria-disabled')).toBe('true');
    expect(byName('Una').textContent).toContain('Not linked as a couple');
    expect(byName('Zed').getAttribute('aria-disabled')).toBe('true');
    expect(byName('Zed').textContent).toContain('Couples sessions left: 0');
    expect(byName('Pia').getAttribute('aria-disabled')).toBe('true');
    expect(byName('Pia').textContent).toContain('Their partner has no couples sessions left.');
    expect(byName('Ora').getAttribute('aria-disabled')).toBeNull();
  });

  const t3 = (host: HTMLElement) => must(options(host).find((o) => o.value === 'T3'), 'T3 option');

  it('a_manager_member_page_disables_couples_when_the_partner_is_at_zero', async () => {
    installBookApi();
    const host = mountDialog('manager', { initial: undefined, member: linked({ partner: { member_id: 'M3', display_name: 'X', couples_available: 0 } as never }) });
    await flush();
    expect(t3(host).disabled).toBe(true);
    expect(t3(host).textContent).toContain('Their partner has no couples sessions left.');
    expect(must(options(host).find((o) => o.value === 'T1'), 'T1').disabled).toBe(false);
  });

  it('a_manager_member_picked_under_a_session_cannot_switch_to_couples_at_zero', async () => {
    installBookApi({ members: () => ({ data: [linked({ couples_credit: credit(0) })], next_cursor: null }) });
    const host = mountDialog('manager', { initial: undefined });
    await flush();
    await selectOption(must(typeSelect(host), 'type'), 'T1');
    await selectOption(must(dlg(host).querySelector<HTMLSelectElement>('[data-testid="book-staff"]'), 'staff'), 'S1');
    await pickMember(dlg(host), 'Dana');
    await flush();
    expect(t3(host).disabled).toBe(true);
    expect(t3(host).textContent).toContain('Couples sessions left: 0');
    await selectOption(must(typeSelect(host), 'type'), 'T3');
    expect(must(typeSelect(host), 'type').value).toBe('T1');
  });

  it('a_manager_member_page_leaves_couples_open_when_both_are_usable', async () => {
    installBookApi();
    const host = mountDialog('manager', { initial: undefined, member: linked() });
    await flush();
    expect(t3(host).disabled).toBe(false);
  });
});
