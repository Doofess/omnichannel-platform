import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { ConsultantDialog } from '../../../src/renderer/appointments/ConsultantDialog';
import { buttonByLabel, buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { booked, dialogOf, en, installBookApi, member, mountCalendar, must, PROVIDERS } from './bookFixtures';

// The final fix pass of plan 24: one describe per finding. Tuesday 20 Oct 2026, so the week of 26 Oct is the future.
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

type Calls = ReturnType<typeof vi.fn>;
const callsOf = (call: Calls, method: string) => call.mock.calls.filter((c) => c[0] === method);
const row = (over: Partial<Appointment> = {}) => booked('A1', { version: 1, allowed_actions: ['move', 'cancel', 'duration', 'prepared_reminder'], ...over });
const fresh = (over: Partial<Appointment> = {}) => booked('A1', { version: 7, ...over });
const press = async (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);

async function openA1(host: HTMLElement) {
  await flush();
  await click(must(host.querySelector('[data-appt="A1"]'), 'appointment block'));
  await flush();
  return must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
}

describe('9. the WhatsApp reminder button while the preparation is pending', () => {
  it('is disabled until the answer, so a second press opens nothing more', async () => {
    const open = vi.fn();
    window.open = open as unknown as typeof window.open;
    let release: (v: unknown) => void = () => {};
    const call = installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['prepared_reminder'] }),
      preparedReminder: () => new Promise((r) => (release = r)),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'WhatsApp reminder');
    expect(must(buttonByText(pane, 'WhatsApp reminder'), 'reminder button').disabled).toBe(true);
    await press(pane, 'WhatsApp reminder');
    expect(callsOf(call, 'preparedReminder')).toHaveLength(1);
    await act(async () => release({ whatsapp_url: 'https://wa.me/972501234567', prepared_text: 'hi', delivery_status: 'not_sent' }));
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(must(buttonByText(pane, 'WhatsApp reminder'), 'reminder button').disabled).toBe(false);
  });
});

describe('6. an empty reason gets the cursor', () => {
  const reasonOf = (d: ParentNode) => must(d.querySelector('textarea'), 'reason field');

  it('Cancel: pressing Confirm with no reason focuses the reason field', async () => {
    installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['cancel'] }) });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Cancel appointment');
    await flush();
    const d = dlg(host, 'Cancel Appointment');
    await press(d, 'Confirm cancellation');
    expect(d.textContent).toContain('Please write a reason');
    expect(document.activeElement).toBe(reasonOf(d));
  });

  it('Move: a time but no reason focuses the reason field', async () => {
    installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['move'] }) });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Move appointment');
    await flush();
    const d = dlg(host, 'Move Appointment');
    await click(must(d.querySelector('[data-time]'), 'a free time'));
    await press(d, 'Move appointment');
    expect(d.textContent).toContain('Please write a reason');
    expect(document.activeElement).toBe(reasonOf(d));
  });

  it('Hand-off: a trainer and a time but no reason focuses the reason field', async () => {
    installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['move'] }) });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Hand off to another trainer');
    await flush();
    const d = dlg(host, 'Hand Off to Another Trainer');
    await click(must(d.querySelector('[data-trainer="S2"]'), 'trainer chip'));
    await flush();
    await click(must(d.querySelector('[data-time]'), 'a free time'));
    await press(d, 'Hand off to another trainer');
    expect(document.activeElement).toBe(reasonOf(d));
  });

  it('Duration: a changed length but no reason focuses the reason field', async () => {
    installBookApi({ calendar: () => [row()], appointment: () => fresh({ allowed_actions: ['duration'] }) });
    const host = mountCalendar();
    const pane = await openA1(host);
    await click(must(buttonByLabel(pane, 'Change duration'), 'Change duration'));
    await flush();
    const d = dlg(host, 'Change Duration');
    await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
    await press(d, 'Confirm the change');
    expect(d.textContent).toContain('Please write a reason');
    expect(document.activeElement).toBe(reasonOf(d));
  });

  it('Consultant: a pick but no reason focuses the reason field', async () => {
    installBookApi();
    const host = render(
      <Providers me={en}>
        <ConsultantDialog open branchId="b1" role="manager" member={member({ assigned_consultant: null })} providers={PROVIDERS} onClose={() => {}} onDone={() => {}} />
      </Providers>,
    );
    const d = must(host.querySelector('dialog'), 'consultant dialog');
    await click(must(d.querySelector('[data-consultant="C1"]'), 'consultant chip'));
    await press(d, 'Confirm the change');
    expect(d.textContent).toContain('Please write a reason');
    expect(document.activeElement).toBe(reasonOf(d));
  });
});

describe('7. VERSION_CONFLICT on the move confirmation goes back to the form', () => {
  async function typeText(el: Element | null, value: string) {
    if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  // The week of 26 Oct opens on 22 Oct; the first free start is on that Thursday.
  async function toConfirm(allowedNow: () => Appointment['allowed_actions'], version: () => number) {
    let n = 0;
    const call = installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: allowedNow(), version: version() }),
      moveAppointment: () => (++n === 1 ? { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [], currentVersion: 9 } } : fresh({ version: 10 })),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Move appointment');
    await flush();
    const d = dlg(host, 'Move Appointment');
    await click(must(d.querySelector('[data-time]'), 'a free time'));
    await typeText(d.querySelector('textarea'), 'Because');
    await press(d, 'Move appointment');
    expect(dialogOf(host, 'Confirm the Move')).not.toBeNull();
    return { call, host, d };
  }

  it('closes the confirmation, shows the text on the form, and needs a new confirm that carries the new version', async () => {
    let version = 7;
    const { call, host, d } = await toConfirm(() => ['move'], () => version);
    version = 9; // someone else changed it
    await press(dlg(host, 'Confirm the Move'), 'Confirm the move');
    await flush();
    expect(dialogOf(host, 'Confirm the Move')).toBeNull();
    expect(d.textContent).toContain('This was updated in the meantime');
    expect(callsOf(call, 'moveAppointment')).toHaveLength(1);
    // The reason and the time are kept; a new press asks again, and only then is the new version sent.
    expect(d.querySelector('textarea')!.value).toBe('Because');
    await press(d, 'Move appointment');
    expect(callsOf(call, 'moveAppointment')).toHaveLength(1);
    await press(dlg(host, 'Confirm the Move'), 'Confirm the move');
    expect(callsOf(call, 'moveAppointment')).toHaveLength(2);
    expect(callsOf(call, 'moveAppointment')[1]![3]).toMatchObject({ expected_version: 9 });
  });

  it('shows the not-allowed state, not a dead Confirm, when the re-read lost move', async () => {
    let allowed: Appointment['allowed_actions'] = ['move'];
    const { call, host, d } = await toConfirm(() => allowed, () => 9);
    allowed = ['cancel'];
    await press(dlg(host, 'Confirm the Move'), 'Confirm the move');
    await flush();
    expect(dialogOf(host, 'Confirm the Move')).toBeNull();
    expect(d.textContent).toContain('You are not allowed to do this');
    expect(must(buttonByText(d, 'Move appointment'), 'move button').disabled).toBe(true);
    expect(callsOf(call, 'moveAppointment')).toHaveLength(1);
  });
});

describe('2. the details pane shows what the phone shows', () => {
  const open = async (over: Partial<Appointment>, rowOver: Partial<Appointment> = {}) => {
    installBookApi({ calendar: () => [row(rowOver)], appointment: () => fresh({ allowed_actions: [], ...over }) });
    const host = mountCalendar();
    return openA1(host);
  };

  it('an override on an expired package, outside branch hours, with a reason and the history tag', async () => {
    const pane = await open({
      credit: { source: 'manager_override', package_expired_now: true, returned: false },
      outside_branch_hours: true,
      cancel_reason: 'Member was ill',
      history: true,
      status: 'cancelled',
    });
    const text = pane.textContent ?? '';
    expect(pane.querySelector('[data-testid="detail-credit"]')?.textContent).toBe('No session credit (manager approval)');
    expect(text).toContain('Package expired');
    expect(text).toContain('Outside branch hours');
    expect(text).toContain('Reason: Member was ill');
    expect(text).toContain('History');
  });

  it('the credit line is a package, or a returned workout; a counselling meeting names the session', async () => {
    let pane = await open({ credit: { source: 'package', returned: false } });
    expect(pane.querySelector('[data-testid="detail-credit"]')?.textContent).toBe('From a package');
    expect(pane.textContent).not.toContain('Package expired');
    expect(pane.textContent).not.toContain('Outside branch hours');
    expect(pane.textContent).not.toContain('History');
    cleanup();
    pane = await open({ credit: { source: 'package', returned: true } });
    expect(pane.querySelector('[data-testid="detail-credit"]')?.textContent).toBe('Session credit returned');
    cleanup();
    pane = await open({ credit: { source: 'manager_override', returned: false }, provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' } });
    expect(pane.querySelector('[data-testid="detail-credit"]')?.textContent).toBe('No counselling session (manager approval)');
    cleanup();
    pane = await open({ credit: { source: 'package', returned: true }, provider: { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' } });
    expect(pane.querySelector('[data-testid="detail-credit"]')?.textContent).toBe('Counselling session returned');
  });

  it('provider_access_off shows the warning line with the provider name, and nothing otherwise', async () => {
    let pane = await open({ provider_access_off: true, provider: { staff_id: 'T9', display_name: 'Dana', kind: 'trainer' } });
    expect(pane.querySelector('[data-testid="detail-provider-off"]')?.textContent).toBe(
      "Dana's access to this branch is off. This session can only be handed to another trainer or cancelled.",
    );
    cleanup();
    pane = await open({ provider_access_off: true, provider: { staff_id: 'C9', display_name: 'Dana', kind: 'consultant' } });
    expect(pane.querySelector('[data-testid="detail-provider-off"]')?.textContent).toBe(
      "Dana's access to this branch is off. This appointment can only be cancelled.",
    );
    cleanup();
    pane = await open({});
    expect(pane.querySelector('[data-testid="detail-provider-off"]')).toBeNull();
  });

  it('shows no credit line when the appointment has none', async () => {
    const pane = await open({});
    expect(pane.querySelector('[data-testid="detail-credit"]')).toBeNull();
  });
});
