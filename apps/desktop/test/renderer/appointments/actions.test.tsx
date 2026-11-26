import { act, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import { Providers } from '../../../src/renderer/app/Providers';
import { ColourDialog } from '../../../src/renderer/appointments/ColourDialog';
import { MoveDialog } from '../../../src/renderer/appointments/MoveDialog';
import { buttonByLabel, buttonByText, cleanup, click, expectStarred, render, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { booked, dialogOf, en, installBookApi, mountCalendar, must, problem } from './bookFixtures';

beforeEach(() => {
  stubMatchMedia(() => false);
  // Tuesday 20 Oct 2026: the week of 26 Oct is in the future. Only Date is faked; timers stay real.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Calls = ReturnType<typeof vi.fn>;
const callsOf = (call: Calls, method: string) => call.mock.calls.filter((c) => c[0] === method);
const WRITES = ['book', 'moveAppointment', 'cancelAppointment', 'changeDuration', 'setAppointmentColour', 'setTypeColour', 'setMemberColour', 'setCoupleColour', 'reassignConsultant'];
const writesOf = (call: Calls) => call.mock.calls.filter((c) => WRITES.includes(c[0] as string));

// The row the calendar holds (stale: version 1, every action) and what the server says when the pane re-reads.
const row = (over: Partial<Appointment> = {}) => booked('A1', { version: 1, allowed_actions: ['move', 'cancel', 'duration', 'prepared_reminder'], ...over });
const fresh = (over: Partial<Appointment> = {}) => booked('A1', { version: 7, ...over });

async function typeText(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('typeText: textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Opens A1 from the calendar and waits for the pane's re-read. */
async function openA1(host: HTMLElement) {
  await flush();
  await click(must(host.querySelector('[data-appt="A1"]'), 'appointment block'));
  await flush();
  return must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
}
const actionTexts = (pane: HTMLElement) => [...pane.querySelectorAll('[data-testid="detail-actions"] button')].map((b) => b.textContent);
const press = async (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const reasonOf = (d: ParentNode) => d.querySelector('textarea');

/** The week of 26 Oct 2026 opens on 22 Oct: 06:00Z and 06:30Z are free starts on the Thursday. */
const FIRST_TIME = '2026-10-22T06:00:00Z';
const firstChip = (d: ParentNode) => must(d.querySelector<HTMLElement>('[data-time]'), 'a free time').dataset.time!;

describe('details pane actions', () => {
  it('actions follow the fresh allowed_actions, never the row or the role alone', async () => {
    // A receptionist on a consultant meeting: the row claims everything, the re-read allows move and cancel.
    installBookApi({
      calendar: () => [row({ provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' } })],
      appointment: () => fresh({ provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' }, allowed_actions: ['move', 'cancel'] }),
    });
    let host = mountCalendar({ roles: ['receptionist'] });
    let pane = await openA1(host);
    expect(actionTexts(pane)).toEqual(['Move appointment', 'Cancel appointment']);
    cleanup();

    // A trainer on a trainee's session.
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['move', 'duration', 'cancel', 'prepared_reminder'] }),
    });
    host = mountCalendar({ roles: ['trainer'], ownStaffId: 'S1' });
    pane = await openA1(host);
    expect(actionTexts(pane)).toEqual(['WhatsApp reminder', 'Move appointment', 'Hand off to another trainer', 'Cancel appointment']);
    // The length pencil sits on the time row, with no text and the old button's words as its name.
    expect(buttonByLabel(pane, 'Change duration')!.textContent).toBe('');
    cleanup();

    // A cancelled appointment: nothing, and no colour row.
    installBookApi({
      calendar: () => [row({ status: 'cancelled' })],
      appointment: () => fresh({ status: 'cancelled', allowed_actions: [] }),
    });
    host = mountCalendar();
    pane = await openA1(host);
    expect(actionTexts(pane)).toEqual([]);
    expect(pane.querySelector('[data-testid="colour-open"]')).toBeNull();
  });

  it('no action shows before the re-read answers, even when the row lists them', async () => {
    let release: (a: Appointment) => void = () => {};
    installBookApi({ calendar: () => [row()], appointment: () => new Promise((r) => (release = r)) });
    const host = mountCalendar();
    const pane = await openA1(host);
    expect(actionTexts(pane)).toEqual([]);
    await act(async () => release(fresh({ allowed_actions: ['cancel'] })));
    await flush();
    expect(actionTexts(pane)).toEqual(['Cancel appointment']);
  });

  describe('move', () => {
    const open = async (handlers: Parameters<typeof installBookApi>[0] = {}) => {
      const call = installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['move'] }), ...handlers });
      const host = mountCalendar();
      const pane = await openA1(host);
      await press(pane, 'Move appointment');
      await flush();
      return { call, host, d: dlg(host, 'Move Appointment') };
    };

    it('stars the time and the reason and has no new-trainer legend', async () => {
      const { d } = await open();
      expect(must(d.querySelector('.time-picker .week-title'), 'time title').querySelector('.field-required')).not.toBeNull();
      expectStarred(must(reasonOf(d), 'reason'));
      expect(d.querySelector('legend')).toBeNull();
    });

    it('needs a reason; confirm sends MoveBody with expected_version from the re-read and confirmed: true', async () => {
      const { call, host, d } = await open({ moveAppointment: () => fresh({ version: 8 }) });
      const time = firstChip(d);
      expect(time).toBe(FIRST_TIME);
      await click(must(d.querySelector(`[data-time="${time}"]`), 'time chip'));
      await press(d, 'Move appointment'); // no reason yet
      expect(d.textContent).toContain('Please write a reason');
      expect(dialogOf(host, 'Confirm the Move')).toBeNull();
      expect(callsOf(call, 'moveAppointment')).toHaveLength(0);

      await typeText(reasonOf(d), '  Trainer is out  ');
      await press(d, 'Move appointment');
      const c = dlg(host, 'Confirm the Move');
      expect(c.textContent).toContain('Dana Levi');
      expect(callsOf(call, 'moveAppointment')).toHaveLength(0);
      await press(c, 'Confirm the move');
      const sent = callsOf(call, 'moveAppointment');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.slice(1, 5)).toEqual(['b1', 'A1', { starts_at: time, expected_version: 7, confirmed: true, reason: 'Trainer is out' }, 'manager']);
      expect((sent[0]![5] as { idempotencyKey: string }).idempotencyKey).toMatch(/[0-9a-f-]{36}/);
      expect(dialogOf(host, 'Move Appointment')).toBeNull(); // done: closed
    });

    it('VERSION_CONFLICT shows its text, re-reads the appointment and reloads the calendar; nothing else is sent', async () => {
      const { call, host, d } = await open({ moveAppointment: () => problem('VERSION_CONFLICT', { status: 409, currentVersion: 9 }) });
      await click(must(d.querySelector('[data-time]'), 'time chip'));
      await typeText(reasonOf(d), 'Because');
      await press(d, 'Move appointment');
      const c = dlg(host, 'Confirm the Move');
      const readsBefore = callsOf(call, 'appointment').length;
      const reloadsBefore = callsOf(call, 'calendar').length;
      await press(c, 'Confirm the move');
      await flush();
      // Back on the form (the confirmation is gone), which carries the text; a new confirm is needed.
      expect(c.isConnected).toBe(false);
      expect(d.textContent).toContain('This was updated in the meantime');
      expect(callsOf(call, 'appointment').length).toBeGreaterThan(readsBefore);
      expect(callsOf(call, 'calendar').length).toBeGreaterThan(reloadsBefore);
      expect(writesOf(call)).toHaveLength(1);
    });

    it('MEMBER_OVERLAP on move resends with overlap_confirmation', async () => {
      let n = 0;
      const { call, host, d } = await open({
        moveAppointment: () =>
          ++n === 1
            ? problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
                overlapConfirmation: 'tok-1',
                conflicts: [{ appointment_id: 'X', starts_at: '2026-10-22T07:30:00Z', ends_at: '2026-10-22T08:30:00Z' }],
              })
            : fresh({ version: 8 }),
      });
      await click(must(d.querySelector('[data-time]'), 'time chip'));
      await typeText(reasonOf(d), 'Because');
      await press(d, 'Move appointment');
      await press(dlg(host, 'Confirm the Move'), 'Confirm the move');
      const o = dlg(host, 'There is already an appointment at this time');
      expect(o.textContent).toContain('10:30–11:30'); // 22 Oct is still summer time
      await press(o, 'Book anyway');
      const sent = callsOf(call, 'moveAppointment');
      expect(sent).toHaveLength(2);
      expect(sent[1]![3]).toEqual({ ...(sent[0]![3] as object), overlap_confirmation: 'tok-1' });
      expect(dialogOf(host, 'Move Appointment')).toBeNull();
    });

    it('SLOT_UNAVAILABLE clears only the chosen time and keeps the reason', async () => {
      const { host, d } = await open({ moveAppointment: () => problem('SLOT_UNAVAILABLE') });
      await click(must(d.querySelector('[data-time]'), 'time chip'));
      await typeText(reasonOf(d), 'Because');
      await press(d, 'Move appointment');
      await press(dlg(host, 'Confirm the Move'), 'Confirm the move');
      await flush();
      expect(dialogOf(host, 'Confirm the Move')).toBeNull();
      expect(d.textContent).toContain('That time was just taken');
      expect(d.querySelectorAll('[data-time][aria-pressed="true"]')).toHaveLength(0);
      expect(reasonOf(d)!.value).toBe('Because');
    });
  });

  it('MoveDialog with initialStartsAt opens on that week with that time picked', async () => {
    const call = installBookApi({ appointment: () => fresh({ allowed_actions: ['move'] }) });
    const host = render(
      <Providers me={en}>
        <MoveDialog
          open
          branchId="b1"
          role="manager"
          appt={row()}
          initialStartsAt="2026-10-26T07:30:00Z"
          onMoved={() => {}}
          onClose={() => {}}
        />
      </Providers>,
    );
    await flush();
    const d = dlg(host, 'Move Appointment');
    expect(d.querySelector('.week-day[data-day="2026-10-26"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(d.querySelector('[data-time="2026-10-26T07:30:00Z"]')?.getAttribute('aria-pressed')).toBe('true');
    // The appointment's own time counts as free, and the week is asked for its real length.
    const q = callsOf(call, 'availability').at(-1)![3] as Record<string, unknown>;
    expect(q).toMatchObject({ provider_staff_id: 'S1', exclude_appointment_id: 'A1', duration_minutes: 60 });
    expect(callsOf(call, 'appointment').length).toBeGreaterThan(0); // it re-read the appointment on open
  });

  it('MoveDialog offers nothing when the fresh re-read does not allow move', async () => {
    installBookApi({ appointment: () => fresh({ allowed_actions: ['cancel'] }) });
    const host = render(
      <Providers me={en}>
        <MoveDialog open branchId="b1" role="manager" appt={row()} onMoved={() => {}} onClose={() => {}} />
      </Providers>,
    );
    await flush();
    const d = dlg(host, 'Move Appointment');
    expect(d.textContent).toContain('You are not allowed to do this');
    expect(d.querySelector('[data-time], textarea')).toBeNull();
    expect(must(buttonByText(d, 'Move appointment'), 'move button').disabled).toBe(true);
  });

  describe('hand-off', () => {
    const open = async (handlers: Parameters<typeof installBookApi>[0] = {}) => {
      const call = installBookApi({
        calendar: () => [row()],
        appointment: () => fresh({ allowed_actions: ['move'] }),
        availability: () => ({
          provider_staff_id: 'S2',
          appointment_type_id: 't1',
          duration_minutes: 60,
          timezone: 'Asia/Jerusalem',
          from: '',
          to: '',
          free_windows: [
            { period_id: 'p1', state: 'published_locked', period_version: 1, starts_at: '2026-10-22T06:00:00Z', ends_at: '2026-10-22T08:00:00Z' },
            { period_id: 'p2', state: 'draft', period_version: 1, starts_at: '2026-10-22T10:00:00Z', ends_at: '2026-10-22T12:00:00Z' },
          ],
          eligibility: { bookable: true, reason_codes: [] },
        }),
        ...handlers,
      });
      const host = mountCalendar();
      const pane = await openA1(host);
      await press(pane, 'Hand off to another trainer');
      await flush();
      return { call, host, d: dlg(host, 'Hand Off to Another Trainer') };
    };

    it('stars the new-trainer legend, the time and the reason', async () => {
      const { d } = await open();
      expect(must(d.querySelector('fieldset legend'), 'legend').querySelector('.field-required')).not.toBeNull();
      await click(must(d.querySelector('[data-trainer="S2"]'), 'trainer chip'));
      await flush();
      expect(must(d.querySelector('.time-picker .week-title'), 'time title').querySelector('.field-required')).not.toBeNull();
      expectStarred(must(reasonOf(d), 'reason'));
    });

    it('lists other trainers only, needs a reason and a confirmation, and sends provider_staff_id (D136)', async () => {
      const { call, host, d } = await open({ moveAppointment: () => fresh({ version: 8 }) });
      expect([...d.querySelectorAll('[data-trainer]')].map((b) => b.textContent)).toEqual(['Eli Trainer']);
      await click(must(d.querySelector('[data-trainer="S2"]'), 'trainer chip'));
      await flush();
      // Published time only: the draft window's start is not offered.
      expect(d.querySelector('[data-time="2026-10-22T10:00:00Z"]')).toBeNull();
      expect((callsOf(call, 'availability').at(-1)![3] as { provider_staff_id: string }).provider_staff_id).toBe('S2');
      await click(must(d.querySelector(`[data-time="${FIRST_TIME}"]`), 'time chip'));
      await press(d, 'Hand off to another trainer');
      expect(d.textContent).toContain('Please write a reason');
      expect(callsOf(call, 'moveAppointment')).toHaveLength(0);
      await typeText(reasonOf(d), 'Dana is away');
      await press(d, 'Hand off to another trainer');
      const c = dlg(host, 'Confirm the Hand-Off');
      expect(c.textContent).toContain('Eli Trainer');
      expect(c.textContent).toContain('Both trainers are notified');
      expect(callsOf(call, 'moveAppointment')).toHaveLength(0);
      await press(c, 'Confirm the hand-off');
      const sent = callsOf(call, 'moveAppointment');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.slice(1, 5)).toEqual([
        'b1',
        'A1',
        { provider_staff_id: 'S2', starts_at: FIRST_TIME, expected_version: 7, confirmed: true, reason: 'Dana is away' },
        'manager',
      ]);
    });

    it('a trainer must be chosen first', async () => {
      const { call, d } = await open();
      await press(d, 'Hand off to another trainer');
      expect(d.textContent).toContain('Please choose a trainer');
      expect(callsOf(call, 'moveAppointment')).toHaveLength(0);
    });
  });

  describe('length', () => {
    const open = async (handlers: Parameters<typeof installBookApi>[0] = {}) => {
      const call = installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['duration'] }), ...handlers });
      const host = mountCalendar();
      const pane = await openA1(host);
      await click(must(buttonByLabel(pane, 'Change duration'), 'Change duration'));
      await flush();
      return { call, host, d: dlg(host, 'Change Duration') };
    };

    it('stars the reason', async () => {
      const { d } = await open();
      expectStarred(must(reasonOf(d), 'reason'));
    });

    it('offers 15-minute steps and sends DurationBody', async () => {
      const { call, host, d } = await open({ changeDuration: () => fresh({ version: 8, duration_minutes: 75 }) });
      expect(d.textContent).toContain('60 min');
      await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
      expect(d.textContent).toContain('75 min');
      expect(d.textContent).toContain('10:15'); // 09:00 + 75 min
      await click(must(d.querySelector('button[aria-label="Remove 15 minutes"]'), 'minus'));
      await click(must(d.querySelector('button[aria-label="Remove 15 minutes"]'), 'minus'));
      expect(d.textContent).toContain('45 min');
      await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
      await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
      await press(d, 'Confirm the change'); // no reason
      expect(d.textContent).toContain('Please write a reason');
      expect(callsOf(call, 'changeDuration')).toHaveLength(0);
      await typeText(reasonOf(d), 'Longer warm-up');
      await press(d, 'Confirm the change');
      const sent = callsOf(call, 'changeDuration');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.slice(1, 5)).toEqual(['b1', 'A1', { duration_minutes: 75, expected_version: 7, confirmed: true, reason: 'Longer warm-up' }, 'manager']);
      expect(dialogOf(host, 'Change Duration')).toBeNull();
    });

    it('the confirm button waits for a changed length', async () => {
      const { d } = await open();
      expect(must(buttonByText(d, 'Confirm the change'), 'confirm').disabled).toBe(true);
    });

    it('MEMBER_OVERLAP resends the same body with the token', async () => {
      let n = 0;
      const { call, host, d } = await open({
        changeDuration: () =>
          ++n === 1
            ? problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', { overlapConfirmation: 'tok-2', conflicts: [{ starts_at: '2026-10-26T08:00:00Z', ends_at: '2026-10-26T09:00:00Z' }] })
            : fresh({ version: 8 }),
      });
      await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
      await typeText(reasonOf(d), 'x');
      await press(d, 'Confirm the change');
      await press(dlg(host, 'There is already an appointment at this time'), 'Book anyway');
      const sent = callsOf(call, 'changeDuration');
      expect(sent).toHaveLength(2);
      expect(sent[1]![3]).toEqual({ ...(sent[0]![3] as object), overlap_confirmation: 'tok-2' });
    });
  });

  describe('cancel', () => {
    const open = async (over: Partial<Appointment> = {}, handlers: Parameters<typeof installBookApi>[0] = {}, noCharge = true) => {
      const call = installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['cancel'], ...over }), ...handlers });
      const host = mountCalendar({ noChargeCancel: noCharge });
      const pane = await openA1(host);
      await press(pane, 'Cancel appointment');
      await flush();
      return { call, host, d: dlg(host, 'Cancel Appointment') };
    };

    it('stars the reason', async () => {
      const { d } = await open();
      expectStarred(must(reasonOf(d), 'reason'));
    });

    it('needs a reason; a workout kind shows return_credit on by default; it sends CancelBody', async () => {
      const { call, host, d } = await open({}, { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) });
      const sw = must(d.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'return the workout');
      expect(sw.checked).toBe(true);
      expect(d.textContent).toContain('Return the session credit');
      await press(d, 'Confirm cancellation');
      expect(d.textContent).toContain('Please write a reason');
      expect(callsOf(call, 'cancelAppointment')).toHaveLength(0);
      await typeText(reasonOf(d), 'Member is ill');
      await press(d, 'Confirm cancellation');
      const sent = callsOf(call, 'cancelAppointment');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.slice(1, 5)).toEqual(['b1', 'A1', { expected_version: 7, confirmed: true, reason: 'Member is ill', return_credit: true }, 'manager']);
      expect(dialogOf(host, 'Cancel Appointment')).toBeNull();
    });

    it('switching the workout return off sends return_credit: false', async () => {
      const { call, d } = await open({}, { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) });
      await click(must(d.querySelector('input[type="checkbox"]'), 'return the workout'));
      await typeText(reasonOf(d), 'Late');
      await press(d, 'Confirm cancellation');
      expect(callsOf(call, 'cancelAppointment')[0]![3]).toMatchObject({ return_credit: false });
    });

    it('a workout cancelled by a role without credits.cancel_no_charge has no return choice and sends return_credit: false', async () => {
      const { call, d } = await open({}, { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) }, false);
      expect(d.querySelector('input[type="checkbox"]')).toBeNull();
      await typeText(reasonOf(d), 'Late');
      await press(d, 'Confirm cancellation');
      expect(callsOf(call, 'cancelAppointment')[0]![3]).toEqual({ expected_version: 7, confirmed: true, reason: 'Late', return_credit: false });
    });

    describe('ask to return the workout (plan 34)', () => {
      const TRAINER = ['credits.request_no_charge'];
      const pkg = { source: 'package' as const, returned: false };
      const openAs = async (permissions: string[], over: Partial<Appointment> = { credit: pkg }, handlers: Parameters<typeof installBookApi>[0] = {}) => {
        const call = installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['cancel'], ...over }), ...handlers });
        const powers = requestPowers(permissions);
        const host = mountCalendar({ noChargeCancel: powers.cancelNoCharge, requestPowers: powers });
        const pane = await openA1(host);
        await press(pane, 'Cancel appointment');
        await flush();
        return { call, d: dlg(host, 'Cancel Appointment') };
      };
      const toggle = (d: ParentNode) => [...d.querySelectorAll('label')].find((l) => l.textContent?.includes('Ask to return the session credit'));

      it('a trainer on a package-funded session sees the unchecked toggle with its help; unchecked sends what plan 32 sends', async () => {
        const { call, d } = await openAs(TRAINER, { credit: pkg }, { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) });
        const t = must(toggle(d), 'ask toggle');
        expect(t.querySelector('input')!.checked).toBe(false);
        expect(d.textContent).toContain('The session counts as used until approved.');
        await typeText(reasonOf(d), 'Late');
        await press(d, 'Confirm cancellation');
        expect(callsOf(call, 'cancelAppointment')[0]![3]).toEqual({ expected_version: 7, confirmed: true, reason: 'Late', return_credit: false });
      });

      it('checked, it sends no_charge_request with the cancel reason and says the request was sent', async () => {
        const { call, d } = await openAs(TRAINER, { credit: pkg }, { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) });
        await click(must(toggle(d)?.querySelector('input'), 'ask toggle'));
        await typeText(reasonOf(d), 'Member is ill');
        await press(d, 'Confirm cancellation');
        await flush();
        expect(callsOf(call, 'cancelAppointment')[0]![3]).toEqual({
          expected_version: 7,
          confirmed: true,
          reason: 'Member is ill',
          return_credit: false,
          no_charge_request: { reason: 'Member is ill' },
        });
        expect(document.body.textContent).toContain('Cancelled; request sent');
      });

      it('a manager has no ask toggle (the return choice as today)', async () => {
        const { d } = await openAs(['credits.cancel_no_charge'], { credit: pkg });
        expect(toggle(d)).toBeUndefined();
        expect(d.textContent).toContain('Return the session credit');
      });

      it('a consultant meeting has no ask toggle (the counselling choice as today)', async () => {
        const { d } = await openAs(['credits.request_no_charge'], { provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' }, credit: pkg });
        expect(toggle(d)).toBeUndefined();
        expect(d.querySelector('input[type="checkbox"]')).not.toBeNull();
      });

      it('an override-funded session has no ask toggle', async () => {
        const { d } = await openAs(TRAINER, { credit: { source: 'manager_override', returned: false } });
        expect(toggle(d)).toBeUndefined();
      });

      it('a receptionist has no ask toggle', async () => {
        const { d } = await openAs(['credits.request_free_workout'], { credit: pkg });
        expect(toggle(d)).toBeUndefined();
      });
    });

    it('counselling keeps the return choice without the permission', async () => {
      const { d } = await open({ provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' } }, {}, false);
      expect(d.querySelector('input[type="checkbox"]')).not.toBeNull();
    });

    it('a legacy consultant meeting has nothing to return and sends no return_credit', async () => {
      const { call, d } = await open(
        { provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' }, unfunded_legacy: true },
        { cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }) },
      );
      expect(d.querySelector('input[type="checkbox"]')).toBeNull();
      await typeText(reasonOf(d), 'Late');
      await press(d, 'Confirm cancellation');
      expect(callsOf(call, 'cancelAppointment')[0]![3]).toEqual({ expected_version: 7, confirmed: true, reason: 'Late' });
    });

    it('VERSION_CONFLICT shows its text, re-reads and reloads; the next press sends the new version', async () => {
      let n = 0;
      let version = 7;
      const { call, d } = await open({}, {
        appointment: () => fresh({ allowed_actions: ['cancel'], version }),
        cancelAppointment: () => (++n === 1 ? problem('VERSION_CONFLICT', { currentVersion: 9 }) : fresh({ version: 10, status: 'cancelled' })),
      });
      await typeText(reasonOf(d), 'Late');
      version = 9; // someone else changed it
      const readsBefore = callsOf(call, 'appointment').length;
      const reloadsBefore = callsOf(call, 'calendar').length;
      await press(d, 'Confirm cancellation');
      await flush();
      expect(d.textContent).toContain('This was updated in the meantime');
      expect(callsOf(call, 'appointment').length).toBeGreaterThan(readsBefore);
      expect(callsOf(call, 'calendar').length).toBeGreaterThan(reloadsBefore);
      expect(callsOf(call, 'cancelAppointment')).toHaveLength(1);
      await press(d, 'Confirm cancellation');
      expect(callsOf(call, 'cancelAppointment')[1]![3]).toMatchObject({ expected_version: 9 });
    });
  });

  describe('WhatsApp reminder', () => {
    let open: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      open = vi.fn();
      window.open = open as unknown as typeof window.open;
    });

    it('calls preparedReminder, then window.open(whatsapp_url); it sends nothing itself', async () => {
      const call = installBookApi({
        calendar: () => [row()],
        appointment: () => fresh({ allowed_actions: ['prepared_reminder'] }),
        preparedReminder: () => ({ whatsapp_url: 'https://wa.me/972501234567?text=hi', prepared_text: 'hi', delivery_status: 'not_sent' }),
      });
      const host = mountCalendar();
      const pane = await openA1(host);
      await press(pane, 'WhatsApp reminder');
      expect(callsOf(call, 'preparedReminder')).toHaveLength(1);
      expect(callsOf(call, 'preparedReminder')[0]!.slice(1)).toEqual(['b1', 'A1', 'manager', { language: 'en' }]);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith('https://wa.me/972501234567?text=hi');
      expect(pane.textContent).toContain('WhatsApp opened');
      expect(writesOf(call)).toHaveLength(0);
    });

    it('a couple asks who gets the reminder', async () => {
      const call = installBookApi({
        calendar: () => [row()],
        appointment: () => fresh({ allowed_actions: ['prepared_reminder'], partner_member_id: 'M2', partner_display_name: 'Noa Cohen' }),
        preparedReminder: () => ({ whatsapp_url: 'https://wa.me/972500000002', prepared_text: 'hi', delivery_status: 'not_sent' }),
      });
      const host = mountCalendar();
      const pane = await openA1(host);
      expect(must(buttonByText(pane, 'WhatsApp reminder'), 'reminder').classList.contains('btn-whatsapp')).toBe(true); // D460
      await press(pane, 'WhatsApp reminder');
      expect(callsOf(call, 'preparedReminder')).toHaveLength(0);
      expect(open).not.toHaveBeenCalled();
      // The which-member buttons are the press that opens WhatsApp, so both are WhatsApp buttons (D460).
      expect(must(pane.querySelector<HTMLElement>('.detail-choose'), 'chooser').querySelectorAll('.btn-whatsapp')).toHaveLength(2);
      // The partner's name is also a link to their page (D261): the chooser's button is the one inside .detail-choose.
      await press(must(pane.querySelector<HTMLElement>('.detail-choose'), 'reminder chooser'), 'Noa Cohen');
      expect(callsOf(call, 'preparedReminder')[0]!.slice(1)).toEqual(['b1', 'A1', 'manager', { language: 'en', member_id: 'M2' }]);
      expect(open).toHaveBeenCalledWith('https://wa.me/972500000002');
    });

    it('a failed preparation opens nothing and says so', async () => {
      installBookApi({
        calendar: () => [row()],
        appointment: () => fresh({ allowed_actions: ['prepared_reminder'] }),
        preparedReminder: () => problem('NOT_FOUND'),
      });
      const host = mountCalendar();
      const pane = await openA1(host);
      await press(pane, 'WhatsApp reminder');
      expect(open).not.toHaveBeenCalled();
      expect(pane.querySelector('[role="alert"]')).not.toBeNull();
    });
  });

  it('ColourDialog sets the appointment colour and the block shows it', async () => {
    let colour: Appointment['colour'] = { key: 'blue', source: 'default' };
    const call = installBookApi({
      calendar: () => [row({ colour })],
      appointment: () => fresh({ allowed_actions: [], colour }),
      setAppointmentColour: (_id, key) => {
        colour = { key: key as 'teal', source: 'appointment' };
        return null;
      },
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    expect(host.querySelector('[data-appt="A1"]')!.getAttribute('style')).toContain('--palette-blue');
    await click(must(pane.querySelector('[data-testid="colour-open"]'), 'colour row'));
    const d = dlg(host, 'Appointment Colour');
    expect(d.querySelector('[data-colour="default"]')?.getAttribute('aria-checked')).toBe('true');
    expect(d.querySelectorAll('svg[data-icon="check"]')).toHaveLength(1);
    expect(d.querySelector('[data-colour="default"] svg[data-icon="check"]')).not.toBeNull();
    await click(must(d.querySelector('[data-colour="teal"]'), 'teal'));
    await flush();
    expect(callsOf(call, 'setAppointmentColour')[0]!.slice(1)).toEqual(['A1', 'teal']);
    expect(dialogOf(host, 'Appointment Colour')).toBeNull();
    expect(host.querySelector('[data-appt="A1"]')!.getAttribute('style')).toContain('--palette-teal');
  });

  describe('colour dialog levels', () => {
    const mountDialog = (props: Partial<ComponentProps<typeof ColourDialog>> = {}) =>
      render(
        <Providers me={en}>
          <ColourDialog open current={{ key: 'blue', source: 'default' }} onPick={() => {}} onClose={() => {}} {...props} />
        </Providers>,
      );

    it('the colour dialog lists default and eleven colours', async () => {
      const host = mountDialog();
      await flush();
      const d = dlg(host, 'Appointment Colour');
      const keys = [...d.querySelectorAll('[role="radio"]')].map((b) => b.getAttribute('data-colour'));
      expect(keys).toEqual(['default', 'blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet', 'graphite']);
      expect(d.querySelectorAll('.colour-grid [role="radio"]')).toHaveLength(11);
    });

    it('defaultLabel replaces the default text and hides its dot', async () => {
      const host = mountDialog({ level: 'trainee', name: 'Dana', inherited: 'green', defaultLabel: 'By session type' });
      await flush();
      const def = must(host.querySelector('[data-colour="default"]'), 'default choice');
      expect(def.textContent).toBe('By session type');
      expect(def.querySelector('.colour-dot')).toBeNull();
    });

    it('trainee level shows the trainee title with the name', async () => {
      const host = mountDialog({ level: 'trainee', name: 'Dana' });
      await flush();
      expect(dialogOf(host, 'Calendar Colour for Dana')).not.toBeNull();
    });

    it('couple level shows the couple title with both names', async () => {
      const host = mountDialog({ level: 'couple', name: 'Dana', partnerName: 'Noa' });
      await flush();
      expect(dialogOf(host, 'Calendar Colour for Dana and Noa')).not.toBeNull();
    });

    it('default names the inherited colour from the wire without reading my colours', async () => {
      const colour: Appointment['colour'] = { key: 'pink', source: 'appointment', inherited: 'green' };
      const call = installBookApi({ calendar: () => [row({ colour })], appointment: () => fresh({ allowed_actions: [], colour }) });
      const host = mountCalendar();
      const pane = await openA1(host);
      // The calendar's type filter reads the viewer's colours on its own; opening the dialog adds no read.
      const before = callsOf(call, 'myColours').length;
      await click(must(pane.querySelector('[data-testid="colour-open"]'), 'colour row'));
      await flush();
      const d = dlg(host, 'Appointment Colour');
      expect(must(d.querySelector('[data-colour="default"]'), 'default').textContent).toBe('Default (Green)');
      expect(callsOf(call, 'myColours')).toHaveLength(before);
    });
  });
});
