import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';
import { cleanup, click, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { booked, installBookApi, mountCalendar, must } from './bookFixtures';

// The detail pane's package block (S19, D532): the same facts, order and wording as the phone's detail.
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const detail = { number: 7, count: 48, used: 20, expires_on: '2027-01-12', free: false };
const row = (over: Partial<Appointment> = {}) => booked('A1', { version: 1, allowed_actions: ['cancel'], ...over });
const fresh = (over: Partial<Appointment> = {}) => booked('A1', { version: 7, allowed_actions: [], ...over });

async function open(over: Partial<Appointment>) {
  installBookApi({ calendar: () => [row()], appointment: () => fresh(over) });
  const host = mountCalendar();
  await flush();
  await click(must(host.querySelector('[data-appt="A1"]'), 'appointment block'));
  await flush();
  return must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
}
const text = (pane: HTMLElement, id: string) => pane.querySelector(`[data-testid="${id}"]`)?.textContent;

describe('the detail pane package block', () => {
  it('reads the number line and the usage line', async () => {
    const pane = await open({ credit: { source: 'package', returned: false, package_detail: detail } });
    expect(text(pane, 'detail-credit')).toBe('Session 7 of 48 in the package');
    expect(text(pane, 'detail-credit-usage')).toMatch(/^20 of 48 used · valid until .*2027/);
  });

  it('says no expiry when there is none', async () => {
    const pane = await open({ credit: { source: 'package', returned: false, package_detail: { ...detail, expires_on: null } } });
    expect(text(pane, 'detail-credit-usage')).toBe('20 of 48 used · no expiry');
  });

  it('counselling, free and single', async () => {
    const consultant = { staff_id: 'C1', display_name: 'Noa', kind: 'consultant' } as const;
    let pane = await open({ provider: consultant, credit: { source: 'package', returned: false, package_detail: { ...detail, number: 3, count: 6 } } });
    expect(text(pane, 'detail-credit')).toBe('Counselling session 3 of 6 in the package');
    cleanup();
    pane = await open({ credit: { source: 'package', returned: false, package_detail: { ...detail, free: true } } });
    expect(text(pane, 'detail-credit')).toBe('Free session');
    cleanup();
    pane = await open({ credit: { source: 'package', returned: false, package_detail: { ...detail, count: 1, number: 1 } } });
    expect(text(pane, 'detail-credit')).toBe('Single session');
    cleanup();
    pane = await open({ provider: consultant, credit: { source: 'package', returned: false, package_detail: { ...detail, count: 1, number: 1 } } });
    expect(text(pane, 'detail-credit')).toBe('Single counselling session');
  });

  it('falls back to "From a package" with no usage line, from the single read and not the calendar row', async () => {
    installBookApi({
      calendar: () => [row({ credit: { source: 'package', returned: false, package_detail: detail } })],
      appointment: () => fresh({ credit: { source: 'package', returned: false } }),
    });
    const host = mountCalendar();
    await flush();
    await click(must(host.querySelector('[data-appt="A1"]'), 'block'));
    await flush();
    const pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'pane');
    expect(text(pane, 'detail-credit')).toBe('From a package');
    expect(pane.querySelector('[data-testid="detail-credit-usage"]')).toBeNull();
  });

  it('shows no package line until the single read answers, so the old text never flashes', async () => {
    let answer: (a: Appointment) => void = () => {};
    installBookApi({
      calendar: () => [row({ credit: { source: 'package', returned: false } })],
      appointment: () => new Promise<Appointment>((resolve) => (answer = resolve)),
    });
    const host = mountCalendar();
    await flush();
    await click(must(host.querySelector('[data-appt="A1"]'), 'block'));
    await flush();
    let pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'pane');
    expect(pane.querySelector('[data-testid="detail-credit"]')).toBeNull();
    answer(fresh({ credit: { source: 'package', returned: false, package_detail: detail } }));
    await flush();
    pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'pane');
    expect(text(pane, 'detail-credit')).toBe('Session 7 of 48 in the package');
  });

  it('falls back to the line of the calendar row when the single read fails', async () => {
    installBookApi({
      calendar: () => [row({ credit: { source: 'package', returned: false } })],
      appointment: () => ({ ok: false, problem: { status: 503, code: 'UNAVAILABLE', fieldErrors: [] } }),
    });
    const host = mountCalendar();
    await flush();
    await click(must(host.querySelector('[data-appt="A1"]'), 'block'));
    await flush();
    const pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'pane');
    expect(text(pane, 'detail-credit')).toBe('From a package');
  });

  it('returned and override keep their texts with no usage line', async () => {
    let pane = await open({ credit: { source: 'package', returned: true, package_detail: detail } });
    expect(text(pane, 'detail-credit')).toBe('Session credit returned');
    expect(pane.querySelector('[data-testid="detail-credit-usage"]')).toBeNull();
    cleanup();
    pane = await open({ credit: { source: 'manager_override', returned: false, package_detail: detail } });
    expect(text(pane, 'detail-credit')).toBe('No session credit (manager approval)');
    expect(pane.querySelector('[data-testid="detail-credit-usage"]')).toBeNull();
  });

  it('a couples session shows both blocks with the names', async () => {
    const pane = await open({
      partner_member_id: 'M2',
      partner_display_name: 'Eli Bar',
      credit: { source: 'package', returned: false, package_detail: detail },
      partner_credit: { source: 'package', returned: false, package_detail: { ...detail, number: 2, count: 12, used: 1, expires_on: null } },
    });
    expect(text(pane, 'detail-credit')).toBe('Session 7 of 48 in the package');
    expect(text(pane, 'detail-partner-credit')).toBe('Session 2 of 12 in the package');
    expect(text(pane, 'detail-partner-credit-usage')).toBe('1 of 12 used · no expiry');
    const blocks = pane.querySelector('[data-testid="detail-credit"]')!.closest('.detail-credit-block')!;
    expect(blocks.textContent).toContain('Dana Levi');
    expect(pane.querySelector('[data-testid="detail-partner-credit"]')!.closest('.detail-credit-block')!.textContent).toContain('Eli Bar');
  });

  it('a single member has no names and no partner block', async () => {
    const pane = await open({ credit: { source: 'package', returned: false, package_detail: detail } });
    expect(pane.querySelector('[data-testid="detail-partner-credit"]')).toBeNull();
    expect(pane.querySelector('.detail-credit-name')).toBeNull();
  });

  it('the expired warning sits in its side block with an icon', async () => {
    const pane = await open({ credit: { source: 'package', returned: false, package_expired_now: true, package_detail: detail } });
    const warn = must(pane.querySelector('.detail-credit-block .detail-note-warn'), 'expired warning');
    expect(warn.textContent).toContain('Package expired');
    expect(warn.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('the colour dot and the warnings', () => {
  it('the colour dot ends the Type row, is named, and opens the colour dialog', async () => {
    const pane = await open({});
    const dot = must(pane.querySelector<HTMLButtonElement>('[data-testid="colour-open"]'), 'dot');
    expect(dot.getAttribute('aria-label')).toBe('Colour: Blue');
    expect(dot.closest('dd')!.previousElementSibling!.textContent).toBe('Type');
    expect(pane.querySelectorAll('button.detail-colour')).toHaveLength(1);
    await click(dot);
    await flush();
    expect(pane.ownerDocument.querySelector('dialog[aria-label="Appointment Colour"]')).not.toBeNull();
  });

  it('each warning line has an aria-hidden icon; the cancel reason and history tag stay plain', async () => {
    const pane = await open({
      provider_access_off: true,
      outside_branch_hours: true,
      cancel_reason: 'Ill',
      history: true,
      status: 'cancelled',
    });
    for (const w of pane.querySelectorAll('.detail-notes .detail-note-warn')) {
      expect(w.querySelector('svg[aria-hidden="true"]'), w.textContent ?? '').not.toBeNull();
    }
    expect(pane.querySelectorAll('.detail-notes .detail-note-warn')).toHaveLength(2);
    expect(pane.querySelector('.detail-notes [data-testid="detail-provider-off"]')).not.toBeNull();
    expect(pane.querySelector('.detail-notes')!.textContent).toContain('Reason: Ill');
    expect(pane.querySelector('.detail-notes')!.textContent).toContain('History');
  });
});
