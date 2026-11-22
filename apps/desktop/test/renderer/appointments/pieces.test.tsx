import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { Providers } from '../../../src/renderer/app/Providers';
import { Dialog } from '../../../src/renderer/ui/Dialog';
import { ConfirmDialog } from '../../../src/renderer/ui/ConfirmDialog';
import { MemberSearch } from '../../../src/renderer/appointments/MemberSearch';
import { OverlapDialog } from '../../../src/renderer/appointments/OverlapDialog';
import { TimePicker } from '../../../src/renderer/appointments/TimePicker';
import { buttonByText, cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';
import { flush, installApi } from '../calendar/fakeApi';
import { pointsTo } from '../ui/pointing';

const en = { language: 'en', form_of_address: null } as const;
const wrap = (ui: React.ReactNode) => render(<Providers me={en}>{ui}</Providers>);

beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// Jerusalem is UTC+2 in January, so 09:00 local is 07:00Z. 2030-01-08 is a Tuesday.
const WINDOW = {
  period_id: 'p1',
  state: 'published_locked',
  period_version: 1,
  starts_at: '2030-01-08T07:00:00Z',
  ends_at: '2030-01-08T08:30:00Z',
};
const availability = (windows: unknown[]) => () => ({
  provider_staff_id: 'S1',
  appointment_type_id: 't1',
  duration_minutes: 60,
  timezone: 'Asia/Jerusalem',
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
});
const picker = (over: Record<string, unknown> = {}) => (
  <TimePicker
    branchId="b1"
    role="manager"
    providerId="S1"
    typeId="t1"
    durationMinutes={60}
    value={null}
    onChange={() => {}}
    initialDate={Temporal.PlainDate.from('2030-01-08')}
    {...over}
  />
);

describe('TimePicker', () => {
  it.each([
    ['he', 'right', 'left'],
    ['en', 'left', 'right'],
  ] as const)('the week buttons in %s point %s back and %s forward', async (language, back, forward) => {
    installApi({ availability: availability([WINDOW]) });
    const host = render(<Providers me={{ language, form_of_address: null }}>{picker()}</Providers>);
    await flush();
    const [prev, next] = [...host.querySelectorAll('.week-nav svg')];
    expect(pointsTo(prev!)).toBe(back);
    expect(pointsTo(next!)).toBe(forward);
  });

  it('the week buttons carry the previous and next carets', async () => {
    installApi({ availability: availability([WINDOW]) });
    const host = wrap(picker());
    await flush();
    const nav = [...host.querySelectorAll('.week-nav svg')].map((s) => s.getAttribute('data-icon'));
    expect(nav).toEqual(['caret-left', 'caret-right']);
  });

  it('shows 09:00 and 09:30 for a 09:00-10:30 window and 60 min', async () => {
    installApi({ availability: availability([WINDOW]) });
    const host = wrap(picker());
    await flush();
    const times = [...host.querySelectorAll<HTMLElement>('[data-time]')].map((b) => b.textContent);
    expect(times).toEqual(['09:00', '09:30']);
  });

  it("opens on initialDate's week and keeps a value outside the free starts unselected with the not-free note", async () => {
    const call = installApi({ availability: availability([WINDOW]) });
    const onChange = vi.fn();
    const host = wrap(picker({ value: '2030-01-08T08:00:00Z', onChange }));
    await flush();
    const q = call.mock.calls.find((c) => c[0] === 'availability')![3] as { from: string; to: string };
    expect(Date.parse(q.from)).toBeLessThanOrEqual(Date.parse('2030-01-08T07:00:00Z'));
    expect(Date.parse(q.to)).toBeGreaterThan(Date.parse('2030-01-08T07:00:00Z'));
    expect(Date.parse(q.to) - Date.parse(q.from)).toBeLessThan(8 * 86_400_000);
    expect(host.querySelector('[data-time][aria-pressed="true"]')).toBeNull();
    expect(host.textContent).toContain('This time is no longer free');
    await click(host.querySelector('[data-time]'));
    expect(onChange).toHaveBeenCalledWith('2030-01-08T07:00:00Z');
  });

  it('opens on the first week with a free start when there is no initialDate', async () => {
    const at = Temporal.Now.zonedDateTimeISO('Asia/Jerusalem')
      .toPlainDate()
      .add({ days: 12 })
      .toZonedDateTime({ timeZone: 'Asia/Jerusalem', plainTime: '09:00' });
    const w = { ...WINDOW, starts_at: at.toInstant().toString(), ends_at: at.add({ minutes: 90 }).toInstant().toString() };
    installApi({
      availability: (_b, _r, q) => {
        const { from, to } = q as { from: string; to: string };
        const inside = Date.parse(w.starts_at) >= Date.parse(from) && Date.parse(w.starts_at) < Date.parse(to);
        return availability(inside ? [w] : [])();
      },
    });
    const host = wrap(picker({ initialDate: undefined }));
    for (let i = 0; i < 8; i += 1) await flush();
    expect(host.querySelectorAll('[data-time]')).toHaveLength(2);
  });
});

describe('MemberSearch', () => {
  const m = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    id,
    display_name: name,
    phone_e164: '+972500000000',
    active: true,
    bookable: true,
    credit: null,
    couples_credit: null,
    couple_id: null,
    ...over,
  });

  it('debounces 250 ms, picks with arrows and Enter, and cannot pick an inactive member', async () => {
    vi.useFakeTimers();
    const call = installApi({
      members: () => ({ data: [m('m1', 'Dana'), m('m2', 'Dani', { active: false, bookable: false }), m('m3', 'Dave')], next_cursor: null }),
    });
    const onChange = vi.fn();
    const host = wrap(<MemberSearch branchId="b1" role="manager" value={null} onChange={onChange} />);
    const input = host.querySelector('input[role="combobox"]')!;
    await typeInto(input, 'da');
    await act(async () => void (await vi.advanceTimersByTimeAsync(249)));
    expect(call.mock.calls.filter((c) => c[0] === 'members')).toHaveLength(0);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    const calls = call.mock.calls.filter((c) => c[0] === 'members');
    expect(calls).toHaveLength(1);
    expect(calls[0]![3]).toEqual({ search: 'da' });
    const press = (k: string) => act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
    press('ArrowDown');
    press('ArrowDown'); // Dani, inactive
    press('Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(host.querySelector('[role="option"][aria-disabled="true"]')?.textContent).toContain('Inactive');
    await click(host.querySelectorAll('[role="option"]')[1]);
    expect(onChange).not.toHaveBeenCalled();
    press('ArrowDown'); // Dave
    press('Enter');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].id).toBe('m3');
  });

  it('searches again when the user types back the name a pick wrote into the box (issue 48)', async () => {
    vi.useFakeTimers();
    const call = installApi({ members: () => ({ data: [m('m1', 'Dana'), m('m3', 'Dave')], next_cursor: null }) });
    const host = wrap(<MemberSearch branchId="b1" role="manager" value={null} onChange={vi.fn()} />);
    const input = host.querySelector('input[role="combobox"]')!;
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(250)));
    const searches = () => call.mock.calls.filter((c) => c[0] === 'members');
    await typeInto(input, 'da');
    await settle();
    await click(host.querySelectorAll('[role="option"]')[0]); // Dana: the box now says Dana
    await settle();
    expect(searches()).toHaveLength(1); // the pick's own text is not a search
    await typeInto(input, 'Dan'); // one letter off, then back
    await settle();
    await typeInto(input, 'Dana');
    await settle();
    // Each settled term after the pick is a search, the picked name typed back included.
    expect(searches().map((c) => c[3])).toEqual([{ search: 'da' }, { search: 'Dan' }, { search: 'Dana' }]);
    expect(host.querySelector('[role="listbox"]')!.hasAttribute('hidden')).toBe(false);
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  });

  it('a re-pick after the member changed elsewhere gets the new copy, even with the same term typed back (issue 48)', async () => {
    vi.useFakeTimers();
    let reads = 0;
    const call = installApi({
      members: () => {
        reads += 1;
        // A consultant was assigned between the first search and the next one (the booking form's consultant window).
        return { data: [m('m1', 'Dana', { assigned_consultant: reads === 1 ? null : { staff_id: 'C1', display_name: 'Noa' } })], next_cursor: null };
      },
    });
    const onChange = vi.fn();
    const host = wrap(<MemberSearch branchId="b1" role="manager" value={null} onChange={onChange} />);
    const input = host.querySelector('input[role="combobox"]')!;
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(250)));
    await typeInto(input, 'Dana'); // the whole name, so the pick's write-back changes nothing
    await settle();
    await click(host.querySelectorAll('[role="option"]')[0]);
    expect(onChange.mock.calls[0]![0].assigned_consultant).toBeNull();
    await typeInto(input, ''); // cleared and typed back faster than the debounce: the settled term is the same
    await typeInto(input, 'Dana');
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0); // nothing from the first read is left to pick
    await settle();
    expect(reads).toBe(2); // the same term, read again
    await click(host.querySelectorAll('[role="option"]')[0]);
    expect(onChange.mock.calls[1]![0].assigned_consultant).toEqual({ staff_id: 'C1', display_name: 'Noa' });
  });

  it('the arrow keys cannot bring back the results read before a pick (issue 48)', async () => {
    vi.useFakeTimers();
    const call = installApi({ members: () => ({ data: [m('m1', 'Dana')], next_cursor: null }) });
    const onChange = vi.fn();
    const host = wrap(<MemberSearch branchId="b1" role="manager" value={null} onChange={onChange} />);
    const input = host.querySelector('input[role="combobox"]')!;
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(250)));
    const press = (k: string) => act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
    await typeInto(input, 'Dana'); // the whole name: the pick's write-back leaves the settled term as it was
    await settle();
    await click(host.querySelectorAll('[role="option"]')[0]);
    await settle();
    press('ArrowDown');
    press('Enter');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(call.mock.calls.filter((c) => c[0] === 'members')).toHaveLength(1);
  });

  it('an emptied box after a pick sends nothing and shows no list (issue 48)', async () => {
    vi.useFakeTimers();
    const call = installApi({ members: () => ({ data: [m('m1', 'Dana'), m('m3', 'Dave')], next_cursor: null }) });
    const host = wrap(<MemberSearch branchId="b1" role="manager" value={null} onChange={vi.fn()} />);
    const input = host.querySelector('input[role="combobox"]')!;
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(250)));
    await typeInto(input, 'da');
    await settle();
    await click(host.querySelectorAll('[role="option"]')[0]);
    await settle();
    await typeInto(input, '');
    expect(host.querySelector('[role="listbox"]')!.hasAttribute('hidden')).toBe(true);
    await settle();
    expect(host.querySelector('[role="listbox"]')!.hasAttribute('hidden')).toBe(true);
    expect(call.mock.calls.filter((c) => c[0] === 'members')).toHaveLength(1);
  });
});

describe('OverlapDialog', () => {
  it("lists each conflict's local time", async () => {
    const host = wrap(
      <OverlapDialog
        open
        pending={false}
        onConfirm={() => {}}
        onClose={() => {}}
        conflicts={[
          { starts_at: '2030-01-08T07:00:00Z', ends_at: '2030-01-08T08:00:00Z' },
          { starts_at: '2030-07-09T06:30:00Z', ends_at: '2030-07-09T07:30:00Z' },
        ]}
      />,
    );
    expect(host.textContent).toContain('09:00–10:00');
    expect(host.textContent).toContain('09:30–10:30');
  });
});

describe('ConfirmDialog', () => {
  it('disables confirm while pending and shows the failure', async () => {
    const onConfirm = vi.fn();
    const props = { open: true, title: 'Cancel it', body: 'Sure?', confirmLabel: 'Yes, cancel', onConfirm, onClose: () => {} };
    const host = wrap(<ConfirmDialog {...props} pending failure={{ kind: 'network' }} />);
    const btn = buttonByText(host, 'Yes, cancel')!;
    expect(btn.disabled).toBe(true);
    await click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No connection');
    cleanup();
    const host2 = wrap(<ConfirmDialog {...props} pending={false} failure={null} />);
    await click(buttonByText(host2, 'Yes, cancel'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Dialog', () => {
  it('renders actions in the footer and Esc closes unless closeDisabled', async () => {
    const onClose = vi.fn();
    const host = wrap(
      <Dialog open title="T" onClose={onClose} actions={<button type="button">Go</button>}>
        body
      </Dialog>,
    );
    expect(host.querySelector('.dialog-actions button')?.textContent).toBe('Go');
    const esc = new Event('cancel', { cancelable: true });
    host.querySelector('dialog')!.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(false);
    cleanup();
    const host2 = wrap(
      <Dialog open title="T" onClose={onClose} closeDisabled>
        body
      </Dialog>,
    );
    const esc2 = new Event('cancel', { cancelable: true });
    host2.querySelector('dialog')!.dispatchEvent(esc2);
    expect(esc2.defaultPrevented).toBe(true);
    expect(buttonByText(host2, 'Close')!.disabled).toBe(true);
  });
});
