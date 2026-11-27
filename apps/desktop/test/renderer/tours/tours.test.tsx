// @vitest-environment jsdom
import { act } from 'react';
import type { Tour } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { DeskPage } from '../../../src/renderer/desk/DeskPage';
import { buttonByText, cleanup, click, expectNotStarred, expectStarred, render, stubMatchMedia, typeInto } from '../helpers';
import { chooseView } from '../calendar/viewsFixtures';
import { flush } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { selectOption } from '../appointments/bookFixtures';
import { appt, callsOf, en, GIVERS, must, mount, problem, serve, tour } from './fixtures';

const NOW = '2026-10-26T08:04:00Z'; // 10:04 in Jerusalem
const dialog = () => document.querySelector<HTMLDialogElement>('dialog');
const block = (host: ParentNode, id = 'T1') => host.querySelector<HTMLElement>(`.ab[data-tour="${id}"]`);
const settle = async () => {
  await flush();
  await flush();
};
const open = async (host: HTMLElement, label = 'New tour') => {
  await click(must(buttonByText(host, label), label));
  await settle();
};
/** The desk's way to a tour: New appointment, then Tour in the type list. */
const openDeskTour = async (host: HTMLElement) => {
  await open(host, 'New appointment');
  await selectOption(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'), 'tour');
  await settle();
};
const field = (name: string) => must(dialog()?.querySelector<HTMLInputElement>(name), name);
const bookCall = (call: ReturnType<typeof serve>) => callsOf(call, 'bookTour')[0]!;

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
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('tours on the calendar', () => {
  it('show in the day, week, month and list views with their accessible name', async () => {
    serve({ tours: [tour()] });
    const host = mount();
    await settle();
    const week = must(block(host), 'week block'); // the week view is the default
    expect(week.querySelector('.ab-name')?.textContent).toBe('Gal');
    expect(week.getAttribute('aria-label')).toBe('Tour, Gal Cohen, 10:00–10:10, Rina');
    await chooseView(host, 'day');
    const b = must(block(host), 'day block');
    expect(b.getAttribute('aria-label')).toBe('Tour, Gal Cohen, 10:00–10:10, Rina');
    expect(b.textContent).toContain('Tour');
    expect(b.textContent).toContain('Gal');
    expect(b.hasAttribute('data-draggable')).toBe(false);
    await chooseView(host, 'month');
    expect(host.querySelector('[data-month-cell="2026-10-26"] [data-tour="T1"]')).not.toBeNull();
    await chooseView(host, 'list');
    await settle();
    expect(host.querySelector('[data-list-row][data-tour="T1"]')).not.toBeNull();
  });

  it('a ten-minute tour is 24 px tall', async () => {
    serve({ tours: [tour()] });
    const host = mount();
    await settle();
    expect(must(block(host), 'block').style.getPropertyValue('--h')).toBe('24px');
  });

  it('a tour whose guest was erased is just "Tour", with a name that leaves the guest out', async () => {
    serve({ tours: [tour({ guest: null, guest_erased: true, allowed_actions: ['mark'] })] });
    const host = mount();
    await settle();
    const b = must(block(host), 'block');
    expect(b.getAttribute('aria-label')).toBe('Tour, 10:00–10:10, Rina');
    expect(b.querySelector('.ab-name')?.textContent).toBe('Tour');
  });

  it('a guest whose name is only spaces shows "Tour" in the week view, never an empty block', async () => {
    serve({ tours: [tour({ guest: { name: '  ', phone_e164: '+972501234567' } })] });
    const host = mount();
    await settle();
    const b = must(block(host), 'block');
    expect(b.querySelector('.ab-name')?.textContent).toBe('Tour');
  });

  it('the Tours chip hides and shows them', async () => {
    serve({ tours: [tour()] });
    const host = mount();
    await settle();
    const chip = must(host.querySelector<HTMLButtonElement>('[data-type-chip="__tours"]'), 'tours chip');
    expect(chip.textContent).toContain('Tours');
    await click(chip);
    expect(block(host)).toBeNull();
    await click(chip);
    expect(block(host)).not.toBeNull();
  });

  it('a trainer and a consultant never request tours and get no tour button', async () => {
    for (const role of ['trainer', 'consultant'] as const) {
      const call = serve({ tours: [tour()] });
      const host = mount(role, 'S1');
      await settle();
      expect(callsOf(call, 'tours')).toHaveLength(0);
      expect(callsOf(call, 'tourGivers')).toHaveLength(0);
      expect(buttonByText(host, 'New tour')).toBeNull();
      cleanup();
    }
  });

  it('a receptionist and a manager get New tour beside New appointment', async () => {
    serve({ tours: [] });
    for (const role of ['receptionist', 'manager'] as const) {
      const host = mount(role, 'R1');
      await settle();
      expect(buttonByText(host, 'New tour')).not.toBeNull();
      expect(buttonByText(host, 'New appointment')).not.toBeNull();
      cleanup();
    }
  });

  it('three back-to-back tours stack in one lane, and none can be dragged', async () => {
    const tours = [
      tour({ id: 'T1', starts_at: '2026-10-26T08:00:00Z', ends_at: '2026-10-26T08:10:00Z' }),
      tour({ id: 'T2', starts_at: '2026-10-26T08:10:00Z', ends_at: '2026-10-26T08:20:00Z' }),
      tour({ id: 'T3', starts_at: '2026-10-26T08:20:00Z', ends_at: '2026-10-26T08:30:00Z' }),
    ];
    serve({ tours });
    const host = mount();
    await settle();
    await chooseView(host, 'day');
    const blocks = ['T1', 'T2', 'T3'].map((id) => must(block(host, id), id));
    expect(blocks.map((b) => b.dataset.lane)).toEqual(['0', '0', '0']);
    expect(blocks.map((b) => b.dataset.lanes)).toEqual(['1', '1', '1']);
    expect(blocks.some((b) => b.hasAttribute('data-draggable'))).toBe(false);
  });

  it('the month lists appointments before tours and counts the rest', async () => {
    const make = (h: number) => appt(`2026-10-26T${String(h).padStart(2, '0')}:00:00Z`, `2026-10-26T${String(h + 1).padStart(2, '0')}:00:00Z`);
    serve({ tours: [tour({ starts_at: '2026-10-26T05:00:00Z', ends_at: '2026-10-26T05:10:00Z' })], appts: [make(7), make(8), make(9)] });
    const host = mount();
    await settle();
    await chooseView(host, 'month');
    const cell = must(host.querySelector('[data-month-cell="2026-10-26"]'), 'cell');
    expect(cell.querySelectorAll('[data-appt]')).toHaveLength(3);
    expect(cell.querySelector('[data-tour]')).toBeNull();
    expect(cell.querySelector('[data-more]')?.textContent).toContain('1');
  });

  it('the list interleaves tours with appointments by start', async () => {
    const a1 = appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z', { id: 'A1' });
    const a2 = appt('2026-10-26T09:00:00Z', '2026-10-26T10:00:00Z', { id: 'A2' });
    serve({ tours: [tour()], appts: [a1, a2] });
    const host = mount();
    await settle();
    await chooseView(host, 'list');
    await settle();
    const rows = [...host.querySelectorAll<HTMLElement>('[data-list-row]')].map((r) => r.dataset.appt ?? r.dataset.tour);
    expect(rows).toEqual(['A1', 'T1', 'A2']);
  });

  it('the list leaves out a tour that has ended today and keeps one still to come', async () => {
    vi.setSystemTime(new Date('2026-10-26T13:00:00Z')); // 15:00 in Jerusalem
    serve({
      tours: [
        tour({ id: 'T1', starts_at: '2026-10-26T09:00:00Z', ends_at: '2026-10-26T09:10:00Z' }),
        tour({ id: 'T2', starts_at: '2026-10-26T13:30:00Z', ends_at: '2026-10-26T13:40:00Z' }),
      ],
    });
    const host = mount();
    await settle();
    await chooseView(host, 'list');
    await settle();
    const rows = [...host.querySelectorAll<HTMLElement>('[data-list-row]')].map((r) => r.dataset.tour);
    expect(rows).toEqual(['T2']);
  });

  it('a receptionist as giver filters the tours by giver_staff_id', async () => {
    const call = serve({ tours: [tour(), tour({ id: 'T2', giver_staff_id: 'R2', giver_name: 'Ron' })] });
    const host = mount('manager', 'M1');
    await settle();
    const select = must(host.querySelector<HTMLSelectElement>('[data-testid="provider-filter"]'), 'filter');
    expect([...select.options].map((o) => o.value)).toContain('R2');
    expect(block(host, 'T2')).not.toBeNull();
    await act(async () => {
      select.value = 'R2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(callsOf(call, 'tours').at(-1)![3]).toMatchObject({ giver_staff_id: 'R2' });
    expect(block(host, 'T1')).toBeNull();
    expect(block(host, 'T2')).not.toBeNull();
  });
});

describe('the New tour dialog', () => {
  it('focuses the name, defaults to today, steps by 5 minutes and shows the range', async () => {
    serve();
    const host = mount();
    await settle();
    await open(host);
    expect(document.activeElement).toBe(field('input[autocomplete="off"][data-tour-name]'));
    expect(field('input[type="date"]').value).toBe('2026-10-26');
    expect(field('input[type="time"]').step).toBe('300');
    expect(dialog()?.textContent).toContain('10:00-10:10');
    await typeInto(field('input[type="time"]'), '10:30');
    expect(dialog()?.textContent).toContain('10:30-10:40');
  });

  it('Now, pressed at 10:07 in a dialog opened at 10:04, books 10:05', async () => {
    const call = serve({ handlers: { bookTour: () => tour() } });
    const host = mount();
    await settle();
    await open(host);
    vi.setSystemTime(new Date('2026-10-26T08:07:00Z'));
    await click(must(buttonByText(dialog()!, 'Now'), 'Now'));
    expect(field('input[type="time"]').value).toBe('10:05');
    expect(dialog()?.textContent).toContain('10:05-10:15');
    await typeInto(field('input[data-tour-name]'), 'Gal Cohen');
    await typeInto(field('input[type="tel"]'), '050-1234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    const [, branch, body, role] = bookCall(call);
    expect([branch, role]).toEqual(['b1', 'receptionist']);
    expect(body).toEqual({ starts_at: '2026-10-26T08:05:00Z', guest_name: 'Gal Cohen', guest_phone_e164: '+972501234567' });
  });

  it('a retry after a lost answer resends the same start under the same key, even past the next 5-minute mark', async () => {
    let n = 0;
    const call = serve({ handlers: { bookTour: () => (n++ === 0 ? { ok: false, network: true } : tour()) } });
    const host = mount();
    await settle();
    await open(host);
    vi.setSystemTime(new Date('2026-10-26T08:04:59Z'));
    await typeInto(field('input[data-tour-name]'), 'Gal Cohen');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    expect(field('input[type="time"]').value).toBe('10:00');
    vi.setSystemTime(new Date('2026-10-26T08:05:01Z'));
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book again'));
    const [first, second] = callsOf(call, 'bookTour');
    expect((first![2] as { starts_at: string }).starts_at).toBe('2026-10-26T08:00:00Z');
    expect(second![2]).toEqual(first![2]);
    expect(second![4]).toEqual(first![4]);
  });

  it('Enter in the name field books, and a receptionist has no giver picker', async () => {
    const call = serve({ handlers: { bookTour: () => tour() } });
    const host = mount();
    await settle();
    await open(host);
    expect(dialog()?.querySelector('[data-testid="tour-giver"]')).toBeNull();
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await act(async () => {
      field('input[data-tour-name]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await settle();
    expect(callsOf(call, 'bookTour')).toHaveLength(1);
  });

  it('the phone field is a left-to-right tel field that keeps what was typed beside an inline error', async () => {
    const call = serve();
    const host = mount();
    await settle();
    await open(host);
    const phone = field('input[type="tel"]');
    expect(phone.getAttribute('dir')).toBe('ltr');
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(phone, '123');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    expect(dialog()?.textContent).toContain('Enter a valid phone number.');
    expect(field('input[type="tel"]').value).toBe('123');
    expect(callsOf(call, 'bookTour')).toHaveLength(0);
  });

  it('the guest phone stays as typed when it leaves the field, with its dashes (D527)', async () => {
    serve();
    const host = mount();
    await settle();
    await open(host);
    const phone = field('input[type="tel"]');
    await typeInto(phone, '0501234567');
    await act(async () => {
      phone.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(field('input[type="tel"]').value).toBe('050-123-4567');
  });

  it('a manager picks the giver from tour-givers, busy ones marked', async () => {
    const call = serve({ handlers: { bookTour: () => tour() } });
    const host = mount('manager', 'M1');
    await settle();
    await open(host);
    expect(callsOf(call, 'tourGivers').at(-1)![3]).toEqual({ starts_at: '2026-10-26T08:00:00Z' });
    const select = must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Choose', 'Rina', 'Ron (Busy)']);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    expect(must(buttonByText(dialog()!, 'Book tour'), 'Book').disabled).toBe(true);
    await selectOption(select, 'R1');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    expect(bookCall(call)[2]).toMatchObject({ giver_staff_id: 'R1' });
    expect(GIVERS).toHaveLength(2);
  });

  it('SLOT_UNAVAILABLE with a next free start offers a one-press booking at that time', async () => {
    let n = 0;
    const call = serve({
      handlers: { bookTour: () => (n++ === 0 ? problem('SLOT_UNAVAILABLE', { nextFreeStartsAt: '2026-10-26T08:30:00Z' }) : tour({ starts_at: '2026-10-26T08:30:00Z', ends_at: '2026-10-26T08:40:00Z' })) },
    });
    const host = mount();
    await settle();
    await open(host);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    await click(must(buttonByText(dialog()!, 'Book at 10:30'), 'Book at 10:30'));
    expect(callsOf(call, 'bookTour')).toHaveLength(2);
    expect(callsOf(call, 'bookTour')[1]![2]).toMatchObject({ starts_at: '2026-10-26T08:30:00Z' });
  });

  it('SLOT_UNAVAILABLE with no free time says so', async () => {
    serve({ handlers: { bookTour: () => problem('SLOT_UNAVAILABLE', { nextFreeStartsAt: null }) } });
    const host = mount();
    await settle();
    await open(host);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    expect(dialog()?.textContent).toContain('No time is free that day.');
    expect(buttonByText(dialog()!, 'Book at 10:30')).toBeNull();
  });

  it('after booking, the tour detail opens', async () => {
    serve({ handlers: { bookTour: () => tour() } });
    const host = mount();
    await settle();
    await open(host);
    await typeInto(field('input[data-tour-name]'), 'Gal Cohen');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    await settle();
    expect(host.querySelector('[data-testid="tour-detail"]')?.textContent).toContain('Gal Cohen');
  });
});

describe('the tour detail', () => {
  const pencil = (host: ParentNode) => host.querySelector<HTMLButtonElement>('button[aria-label="Edit tour"]');
  const openEdit = async (host: ParentNode) => {
    await click(must(pencil(host), 'pencil'));
    await settle();
  };
  const save = async () => {
    await click(must(buttonByText(dialog()!, 'Save'), 'save'));
    await settle();
  };
  const endOf = (start: string) => new Date(Date.parse(start) + 10 * 60_000).toISOString().replace('.000Z', 'Z');
  /** A server that remembers: a move and a guest correction each bump the version, as the real one does. */
  const liveServer = (start: Tour, over: Record<string, (...a: unknown[]) => unknown> = {}) => {
    let server = start;
    const call = serve({
      tours: [start],
      handlers: {
        tour: () => server,
        moveTour: (...a: unknown[]) => {
          const body = a[2] as { starts_at: string };
          server = { ...server, starts_at: body.starts_at, ends_at: endOf(body.starts_at), version: server.version + 1 };
          return server;
        },
        editTourGuest: (...a: unknown[]) => {
          const body = a[2] as { guest_name: string; guest_phone_e164: string };
          server = { ...server, guest: { name: body.guest_name, phone_e164: body.guest_phone_e164 }, version: server.version + 1 };
          return server;
        },
        ...over,
      },
    });
    return { call, current: () => server };
  };
  const openLive = async (live: { call: ReturnType<typeof serve> }, role: 'receptionist' | 'manager' = 'receptionist', id = 'T1') => {
    const host = role === 'manager' ? mount('manager', 'M1') : mount();
    await settle();
    await click(must(block(host, id), 'block'));
    await settle();
    return host;
  };

  const openDetail = async (t = tour(), handlers = {}) => {
    const call = serve({ tours: [t], handlers });
    const host = mount();
    await settle();
    await click(must(block(host, t.id), 'block'));
    await settle();
    return { host, call, pane: () => must(host.querySelector<HTMLElement>('[data-testid="tour-detail"]'), 'detail') };
  };

  it('a tour whose giver access is off shows the warning line with the giver name; an ordinary tour shows none', async () => {
    const off = await openDetail(tour({ provider_access_off: true, giver_name: 'Rina' }));
    expect(off.pane().querySelector('[data-testid="detail-provider-off"]')?.textContent).toBe(
      "Rina's access to this branch is off. This tour can only be handed to someone else or cancelled.",
    );
    cleanup();
    const normal = await openDetail(tour());
    expect(normal.pane().querySelector('[data-testid="detail-provider-off"]')).toBeNull();
  });

  it('offers a WhatsApp message in Hebrew and English and opens the returned chat link', async () => {
    const win = vi.spyOn(window, 'open').mockReturnValue(null);
    const { call, pane } = await openDetail(tour(), { preparedTourWhatsapp: () => ({ whatsapp_url: 'https://wa.me/972501234567?text=hi', prepared_text: 'hi', delivery_status: 'not_tracked' }) });
    expect(buttonByText(pane(), 'Message in Hebrew')).not.toBeNull();
    expect(buttonByText(pane(), 'Message in Hebrew')!.classList.contains('btn-whatsapp')).toBe(true); // D460
    expect(buttonByText(pane(), 'Message in English')!.classList.contains('btn-whatsapp')).toBe(true);
    await click(must(buttonByText(pane(), 'Message in English'), 'english'));
    expect(callsOf(call, 'preparedTourWhatsapp')[0]!.slice(1, 4)).toEqual(['b1', 'T1', 'receptionist']);
    expect(callsOf(call, 'preparedTourWhatsapp')[0]![4]).toEqual({ language: 'en' });
    expect(win).toHaveBeenCalledWith('https://wa.me/972501234567?text=hi');
    expect(pane().textContent).toContain('WhatsApp opened. Whether the message was sent is not checked.');
  });

  it('the two message buttons sit in a group named WhatsApp, so a screen reader hears where the message goes', async () => {
    const { pane } = await openDetail(tour());
    const group = must(buttonByText(pane(), 'Message in Hebrew'), 'hebrew').closest('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('WhatsApp');
    expect(group?.contains(buttonByText(pane(), 'Message in English'))).toBe(true);
    expect(group?.contains(buttonByText(pane(), 'Move'))).toBe(false);
  });

  it('the pencil and cancel follow allowed_actions', async () => {
    const none = await openDetail(tour({ allowed_actions: [] }));
    expect(pencil(none.pane())).toBeNull();
    expect(buttonByText(none.pane(), 'Cancel tour')).toBeNull();
    cleanup();
    const some = await openDetail(tour({ allowed_actions: ['move'] }));
    expect(pencil(some.pane())).not.toBeNull();
    expect(buttonByText(some.pane(), 'Cancel tour')).toBeNull();
  });

  it('the pencil sits opposite the title and opens the edit window', async () => {
    const { pane } = await openDetail(tour());
    const head = must(pane().querySelector('.detail-head'), 'head');
    expect(head.firstElementChild?.tagName).toBe('H3');
    const close = must(buttonByText(head, 'Close'), 'close');
    const p = must(pencil(head), 'pencil in the head');
    expect(p.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(p.querySelector('svg[data-icon="pencil-simple"]')).not.toBeNull();
    await openEdit(pane());
    expect(dialog()?.getAttribute('aria-label')).toBe('Edit Tour');
    expect(dialog()?.querySelector('input[data-tour-name]')).not.toBeNull();
    expect(dialog()?.querySelector('input[type="time"]')).not.toBeNull();
  });

  it('the move and correct buttons are gone', async () => {
    const { pane } = await openDetail(tour());
    for (const label of ['Move tour', 'Correct details', 'Move']) expect(buttonByText(pane(), label)).toBeNull();
  });

  it('no pencil when neither move nor edit_guest is allowed', async () => {
    const { pane } = await openDetail(tour({ allowed_actions: ['mark', 'cancel', 'prepared_whatsapp'] }));
    expect(pencil(pane())).toBeNull();
  });

  it('an erased guest with move allowed: the pencil opens a window with only the time', async () => {
    const { pane } = await openDetail(tour({ guest: null, guest_erased: true, allowed_actions: ['move', 'cancel', 'mark'] }));
    await openEdit(pane());
    expect(dialog()?.querySelector('input[type="time"]')).not.toBeNull();
    expect(dialog()?.querySelector('input[data-tour-name]')).toBeNull();
    expect(dialog()?.querySelector('input[type="tel"]')).toBeNull();
  });

  it('the edit window stars the guest name and phone, not the time', async () => {
    const { pane } = await openDetail(tour({ allowed_actions: ['move', 'edit_guest'] }));
    await openEdit(pane());
    expectStarred(field('input[data-tour-name]'));
    expectStarred(field('input[type="tel"]'));
    expectNotStarred(field('input[type="time"]'));
  });

  it('edit_guest without move: only the name and phone', async () => {
    const { pane } = await openDetail(tour({ allowed_actions: ['edit_guest'] }));
    await openEdit(pane());
    expect(dialog()?.querySelector('input[data-tour-name]')).not.toBeNull();
    expect(dialog()?.querySelector('input[type="tel"]')).not.toBeNull();
    expect(dialog()?.querySelector('input[type="time"]')).toBeNull();
    expect(dialog()?.querySelector('input[type="date"]')).toBeNull();
  });

  // ---- saving the edit window

  it('only the name changed: one guest request, the window closes', async () => {
    const live = liveServer(tour());
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(0);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(1);
    expect(callsOf(live.call, 'editTourGuest')[0]![3]).toEqual({ guest_name: 'Gil Cohen', guest_phone_e164: '+972501234567', expected_version: 1 });
    expect(dialog()).toBeNull();
  });

  it('only the time changed: one move request with the giver unchanged', async () => {
    const live = liveServer(tour());
    const host = await openLive(live, 'manager');
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await settle();
    await save();
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(0);
    expect(callsOf(live.call, 'moveTour')).toHaveLength(1);
    expect(callsOf(live.call, 'moveTour')[0]![3]).toEqual({ starts_at: '2026-10-26T09:15:00Z', expected_version: 1 });
    expect(dialog()).toBeNull();
  });

  it('a guest phone saved with an impossible length stays that number: moving the time saves with no phone error', async () => {
    const live = liveServer(tour({ guest: { name: 'Gal Cohen', phone_e164: '+97250123' } }));
    const host = await openLive(live, 'manager');
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await settle();
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(1);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(0);
    expect(dialog()).toBeNull();
  });

  it('both changed: the move first, then the guest with the version the move returned', async () => {
    const live = liveServer(tour({ version: 3 }));
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    const order = live.call.mock.calls.map((c) => c[0]).filter((n) => n === 'moveTour' || n === 'editTourGuest');
    expect(order).toEqual(['moveTour', 'editTourGuest']);
    expect(callsOf(live.call, 'moveTour')[0]![3]).toMatchObject({ expected_version: 3 });
    expect(callsOf(live.call, 'editTourGuest')[0]![3]).toMatchObject({ guest_name: 'Gil Cohen', expected_version: 4 });
    expect(dialog()).toBeNull();
  });

  it('the Save of a move holds the floppy disk', async () => {
    const host = await openLive(liveServer(tour()));
    await openEdit(host);
    expect(must(buttonByText(dialog()!, 'Save'), 'save').querySelector('[data-icon="floppy-disk"]')).not.toBeNull();
  });

  it('nothing changed: Save sends nothing and closes', async () => {
    const live = liveServer(tour());
    const host = await openLive(live);
    await openEdit(host);
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(0);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(0);
    expect(dialog()).toBeNull();
  });

  it('a blank name or a bad phone sends nothing, not even the move', async () => {
    const live = liveServer(tour());
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), '   ');
    expect(must(buttonByText(dialog()!, 'Save'), 'save').disabled).toBe(true);
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await typeInto(field('input[type="tel"]'), '12');
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(0);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(0);
    expect(dialog()?.textContent).toContain('Enter a valid phone number.');
  });

  it('the move fails: nothing is saved, the window stays with the error', async () => {
    const live = liveServer(tour(), { moveTour: () => problem('SLOT_UNAVAILABLE') });
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(1);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(0);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelector('.banner-danger')).not.toBeNull();
    expect(dialog()?.textContent).not.toContain('The new time was saved.');
  });

  it('the move is saved and the guest fails: the window stays open, shows the new time was saved and the error, and the next Save sends only the guest', async () => {
    let guestTries = 0;
    const live = liveServer(tour({ version: 3 }), {
      editTourGuest: (...a: unknown[]) => {
        if (guestTries++ === 0) return problem('VALIDATION_FAILED');
        const body = a[2] as { guest_name: string; guest_phone_e164: string };
        return tour({ starts_at: '2026-10-26T09:15:00Z', ends_at: '2026-10-26T09:25:00Z', guest: { name: body.guest_name, phone_e164: body.guest_phone_e164 }, version: 5 });
      },
    });
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    expect(dialog()).not.toBeNull();
    expect(dialog()?.textContent).toContain('The new time was saved.');
    expect(dialog()?.querySelector('.banner-danger')).not.toBeNull();
    expect(callsOf(live.call, 'editTourGuest')[0]![3]).toMatchObject({ expected_version: 4 });
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(1); // never twice
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(2);
    // the retry carries the version the move returned, never the one the window opened with
    expect(callsOf(live.call, 'editTourGuest')[1]![3]).toMatchObject({ expected_version: 4 });
    expect(dialog()).toBeNull();
  });

  it('a version conflict on the guest reads the tour again, and the next Save uses the re-read version', async () => {
    let guestTries = 0;
    let reread = 0;
    const live = liveServer(tour({ version: 3 }), {
      // someone else changed the tour after the move: the re-read has version 6 and the saved time
      tour: () => (reread++ === 0 ? tour({ version: 3 }) : tour({ starts_at: '2026-10-26T09:15:00Z', ends_at: '2026-10-26T09:25:00Z', version: 6 })),
      editTourGuest: () => {
        if (guestTries++ === 0) return problem('VERSION_CONFLICT', { currentVersion: 6 });
        return tour({ version: 7 });
      },
    });
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    expect(dialog()?.textContent).toContain('The new time was saved.');
    await save();
    expect(callsOf(live.call, 'moveTour')).toHaveLength(1);
    expect(callsOf(live.call, 'editTourGuest')).toHaveLength(2);
    expect(callsOf(live.call, 'editTourGuest')[1]![3]).toMatchObject({ expected_version: 6 });
  });

  it("a retry after a lost move answer reuses the move's key; the guest request has its own key", async () => {
    let moveTries = 0;
    const live = liveServer(tour({ version: 3 }), {
      moveTour: (...a: unknown[]) => {
        if (moveTries++ === 0) return { ok: false, network: true };
        const body = a[2] as { starts_at: string };
        return tour({ starts_at: body.starts_at, ends_at: endOf(body.starts_at), version: 4 });
      },
    });
    const host = await openLive(live);
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await typeInto(field('input[data-tour-name]'), 'Gil Cohen');
    await save();
    expect(dialog()).not.toBeNull();
    await save();
    const moves = callsOf(live.call, 'moveTour');
    expect(moves).toHaveLength(2);
    const key = (c: unknown[]) => (c[5] as { idempotencyKey: string }).idempotencyKey;
    expect(key(moves[0]!)).toBe(key(moves[1]!));
    expect(key(callsOf(live.call, 'editTourGuest')[0]!)).not.toBe(key(moves[0]!));
  });

  it('the cancel window stars the reason choice, not the note', async () => {
    const { pane } = await openDetail(tour());
    await click(must(buttonByText(pane(), 'Cancel tour'), 'cancel'));
    expect(must(dialog()?.querySelector('[data-testid="tour-reason-label"]'), 'reason label').querySelector('.field-required')).not.toBeNull();
    await click(must(dialog()!.querySelector<HTMLInputElement>('input[value="other"]'), 'other'));
    expectNotStarred(must(dialog()?.querySelector<HTMLTextAreaElement>('textarea'), 'note'));
  });

  it('cancel needs a reason, and the note field shows only for Other', async () => {
    const { call, pane } = await openDetail(tour(), { cancelTour: () => tour({ status: 'cancelled', cancel_reason: 'other', allowed_actions: [] }) });
    await click(must(buttonByText(pane(), 'Cancel tour'), 'cancel'));
    const confirm = () => must(buttonByText(dialog()!, 'Confirm cancellation'), 'confirm');
    expect(confirm().disabled).toBe(true);
    expect(dialog()?.querySelector('textarea')).toBeNull();
    // The reason choice is required (D503): its own label holds the star and names the group; the question line has none.
    const reasonLabel = must(dialog()?.querySelector<HTMLElement>('[data-testid="tour-reason-label"]'), 'reason label');
    expect(reasonLabel.querySelector('.field-required')).not.toBeNull();
    expect(dialog()?.querySelector('[role="radiogroup"]')?.getAttribute('aria-labelledby')).toBe(reasonLabel.id);
    expect(dialog()?.querySelector('.appt-lead .field-required')).toBeNull();
    await click(must(dialog()!.querySelector<HTMLInputElement>('input[value="guest_no_answer"]'), 'no answer'));
    expect(dialog()?.querySelector('textarea')).toBeNull();
    await click(must(dialog()!.querySelector<HTMLInputElement>('input[value="other"]'), 'other'));
    const note = must(dialog()?.querySelector<HTMLTextAreaElement>('textarea'), 'note');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, ' changed her mind ');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(confirm());
    expect(callsOf(call, 'cancelTour')[0]![3]).toEqual({ expected_version: 1, reason: 'other', note: 'changed her mind' });
  });

  const sw = (pane: HTMLElement, name: string) => [...pane.querySelectorAll<HTMLButtonElement>('button[role="switch"]')].find((b) => b.textContent?.trim() === name) ?? null;

  it('arrival and joined are switches named by their state', async () => {
    const { pane } = await openDetail(tour({ allowed_actions: ['mark'] }));
    const came = must(sw(pane(), "Didn't come"), 'arrival switch');
    const joined = must(sw(pane(), "Didn't join"), 'joined switch');
    expect(came.getAttribute('aria-checked')).toBe('false');
    expect(joined.getAttribute('aria-checked')).toBe('false');
    expect(pane().querySelector('[data-testid="tour-marks"]')?.contains(came)).toBe(true);
  });

  it('turning arrival off after Came sends attended false', async () => {
    const { call, pane } = await openDetail(tour({ attended: true, allowed_actions: ['mark'] }), { markTour: () => tour({ attended: false }) });
    expect(must(sw(pane(), 'Came'), 'on').getAttribute('aria-checked')).toBe('true');
    await click(sw(pane(), 'Came'));
    expect(callsOf(call, 'markTour')[0]![3]).toEqual({ attended: false, expected_version: 1 });
  });

  it('with the switches shown, the facts list has no attendance or joined rows and the auto-detected note sits under the joined switch', async () => {
    const { pane } = await openDetail(tour({ joined: true, joined_source: 'auto', attended: true, allowed_actions: ['mark'] }));
    const facts = [...pane().querySelectorAll('dt')].map((d) => d.textContent);
    expect(facts).not.toContain('Attendance');
    expect(facts).not.toContain('Joined');
    const joined = must(sw(pane(), 'Joined'), 'joined switch');
    const note = must(pane().querySelector('.tour-auto'), 'auto note');
    expect(note.textContent).toBe('Detected automatically');
    expect(pane().querySelector('dl')?.contains(note)).toBe(false);
    expect(joined.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a viewer who cannot mark sees no attendance or joined row for an unmarked tour', async () => {
    const { pane } = await openDetail(tour({ attended: null, allowed_actions: [] }));
    expect(pane().querySelector('button[role="switch"]')).toBeNull();
    const dts = [...pane().querySelectorAll('dt')].map((d) => d.textContent);
    expect(dts).not.toContain('Attendance');
    expect(dts).not.toContain('Joined');
    expect(pane().textContent).not.toContain("Didn't come");
  });

  it("a viewer who cannot mark sees Didn't come once the tour was marked so", async () => {
    const { pane } = await openDetail(tour({ attended: false, joined: false, allowed_actions: [] }));
    const dts = [...pane().querySelectorAll('dt')].map((d) => d.textContent);
    expect(dts).toContain('Attendance');
    expect(dts).toContain('Joined');
    const dds = [...pane().querySelectorAll('dd')].map((d) => d.textContent);
    expect(dds).toContain("Didn't come");
    expect(dds).toContain("Didn't join");
  });

  it('a viewer who cannot mark sees only the joined row on an auto-joined tour nobody marked', async () => {
    const { pane } = await openDetail(tour({ attended: null, joined: true, joined_source: 'auto', allowed_actions: [] }));
    const dts = [...pane().querySelectorAll('dt')].map((d) => d.textContent);
    expect(dts).not.toContain('Attendance');
    expect(dts).toContain('Joined');
    expect(pane().querySelector('.tour-auto')).not.toBeNull();
  });

  it('correct details and the marks follow allowed_actions', async () => {
    const marks = await openDetail(tour({ allowed_actions: ['mark'] }), { markTour: () => tour({ attended: true }) });
    expect(pencil(marks.pane())).toBeNull();
    await click(must(sw(marks.pane(), "Didn't come"), 'came'));
    expect(callsOf(marks.call, 'markTour')[0]![3]).toEqual({ attended: true, expected_version: 1 });
    await click(must(sw(marks.pane(), "Didn't join"), 'joined'));
    expect(callsOf(marks.call, 'markTour')[1]![3]).toEqual({ joined: true, expected_version: 1 });
    cleanup();
    const edit = await openDetail(tour({ allowed_actions: ['edit_guest'] }), { editTourGuest: () => tour() });
    expect(edit.pane().querySelector('button[role="switch"]')).toBeNull();
    await click(must(pencil(edit.pane()), 'pencil'));
    await typeInto(field('input[type="tel"]'), '052 765 4321');
    await click(must(buttonByText(dialog()!, 'Save'), 'save'));
    expect(callsOf(edit.call, 'editTourGuest')[0]![3]).toEqual({ guest_name: 'Gal Cohen', guest_phone_e164: '+972527654321', expected_version: 1 });
  });

  it('says when the guest joined by themselves', async () => {
    const { pane } = await openDetail(tour({ joined: true, joined_source: 'auto', attended: true, allowed_actions: [] }));
    expect(pane().textContent).toContain('Detected automatically');
    expect(pane().textContent).toContain('Came');
  });

  it('an erased tour says so, keeps its marks and offers no WhatsApp or correction', async () => {
    const { pane } = await openDetail(tour({ guest: null, guest_erased: true, attended: false, joined: true, joined_source: 'staff', allowed_actions: ['mark'] }));
    expect(pane().textContent).toContain('Contact details erased');
    expect(pane().textContent).toContain("Didn't come");
    expect(buttonByText(pane(), 'Message in Hebrew')).toBeNull();
    expect(pencil(pane())).toBeNull(); // only mark is allowed: no pencil
  });

  it('moving a tour sends the new start with the version, and a manager may change the giver', async () => {
    serve({ tours: [tour()], handlers: { moveTour: () => tour() } });
    const host = mount('manager', 'M1');
    await settle();
    await click(must(block(host), 'block'));
    await settle();
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    const call = (window as unknown as { desktop: { api: { call: { mock: { calls: unknown[][] } } } } }).desktop.api.call;
    await click(must(buttonByText(dialog()!, 'Save'), 'save'));
    const sent = call.mock.calls.filter((c) => c[0] === 'moveTour')[0]!;
    expect(sent[3]).toMatchObject({ starts_at: '2026-10-26T09:15:00Z', expected_version: 1 });
    expect(dialog()?.querySelector('[data-testid="tour-giver"]')).not.toBeNull();
    // the edit window leaves the tour's own time out of its giver's busy flag; booking sends no tour_id
    expect(call.mock.calls.filter((c) => c[0] === 'tourGivers').at(-1)![3]).toEqual({ starts_at: '2026-10-26T09:15:00Z', tour_id: 'T1' });
  });

  it('moving a tour whose giver the list lacks changes only the time and keeps the giver shown', async () => {
    const t = tour({ giver_staff_id: 'R3', giver_name: 'Rita' });
    const call = serve({ tours: [t], handlers: { moveTour: () => t } });
    const host = mount('manager', 'M1');
    await settle();
    await click(must(block(host), 'block'));
    await settle();
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await settle();
    const select = must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver');
    expect(select.value).toBe('R3');
    expect(select.selectedOptions[0]?.textContent).toBe('Rita');
    await click(must(buttonByText(dialog()!, 'Save'), 'save'));
    const sent = callsOf(call, 'moveTour')[0]!;
    expect(sent[3]).toEqual({ starts_at: '2026-10-26T09:15:00Z', expected_version: 1 });
  });

  it('after a version conflict the edit window follows a giver changed meanwhile, so a second press never hands the tour back', async () => {
    // someone hands R1's tour to R2 while this manager has the move dialog open
    let handedOff = false;
    let n = 0;
    const call = serve({
      tours: [tour()],
      handlers: {
        tour: () => (handedOff ? tour({ giver_staff_id: 'R2', giver_name: 'Ron', version: 2 }) : tour()),
        moveTour: () => {
          if (n++ > 0) return tour({ giver_staff_id: 'R2', giver_name: 'Ron', version: 3 });
          handedOff = true;
          return problem('VERSION_CONFLICT', { currentVersion: 2 });
        },
      },
    });
    const host = mount('manager', 'M1');
    await settle();
    await click(must(block(host), 'block'));
    await settle();
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '11:15');
    await settle();
    await click(must(buttonByText(dialog()!, 'Save'), 'save'));
    await settle();
    expect(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver').value).toBe('R2');
    await click(must(buttonByText(dialog()!, 'Save'), 'save again'));
    await settle();
    const moves = callsOf(call, 'moveTour');
    expect(moves).toHaveLength(2);
    expect(moves[1]![3]).toEqual({ starts_at: '2026-10-26T09:15:00Z', expected_version: 2 });
  });

  /** A colleague moves the tour 10:00 to 11:00 while the window is open: the guest request conflicts once, the re-read is v2. */
  const conflictServer = () => {
    let guestTries = 0;
    let reread = false;
    return serve({
      tours: [tour()],
      handlers: {
        tour: () => (reread ? tour({ starts_at: '2026-10-26T09:00:00Z', ends_at: '2026-10-26T09:10:00Z', version: 2 }) : tour()),
        moveTour: () => tour({ version: 9 }),
        editTourGuest: () => {
          if (guestTries++ === 0) {
            reread = true;
            return problem('VERSION_CONFLICT', { currentVersion: 2 });
          }
          return tour({ version: 3 });
        },
      },
    });
  };

  it("an edit after a conflict keeps a colleague's move and sends only the guest", async () => {
    const call = conflictServer();
    const host = mount();
    await settle();
    await click(must(block(host), 'block'));
    await settle();
    await openEdit(host);
    await typeInto(field('input[type="tel"]'), '0507654321');
    await save();
    expect(field('input[type="time"]').value).toBe('11:00');
    await save();
    expect(callsOf(call, 'moveTour')).toHaveLength(0);
    const guests = callsOf(call, 'editTourGuest');
    expect(guests).toHaveLength(2);
    expect(guests[1]![3]).toMatchObject({ guest_phone_e164: '+972507654321', expected_version: 2 });
  });

  it('a time the viewer typed stays after a conflict', async () => {
    const call = conflictServer();
    const host = mount();
    await settle();
    await click(must(block(host), 'block'));
    await settle();
    await openEdit(host);
    await typeInto(field('input[type="time"]'), '12:00');
    await typeInto(field('input[type="tel"]'), '0507654321');
    await settle();
    await save();
    expect(callsOf(call, 'moveTour').length).toBeGreaterThan(0);
    expect(field('input[type="time"]').value).toBe('12:00');
  });
});

describe('the desk page', () => {
  const mountDesk = (role: 'receptionist' | 'manager' = 'receptionist', onOpenTour = vi.fn(), extra: { tours?: ReturnType<typeof tour>[]; appts?: ReturnType<typeof appt>[] } = {}) => {
    const call = serve({ tours: extra.tours ?? [tour({ attended: true, joined: true, joined_source: 'auto' })], ...(extra.appts ? { appts: extra.appts } : {}), handlers: { listDeskRequests: () => ({ items: [] }), bookTour: () => tour() } });
    const host = render(
      <Providers me={en}>
        <DeskPage branchId="b1" role={role} staff={powersOf(role)} displayName={null} ownStaffId="R1" onOpenAppointment={vi.fn()} onOpenTour={onOpenTour} />
      </Providers>,
    );
    return { host, call, onOpenTour };
  };

  it("lists today's tours with their marks, and a row opens the tour", async () => {
    const { host, onOpenTour } = mountDesk();
    await settle();
    const row = must(host.querySelector<HTMLElement>('[data-testid="desk-tour-T1"]'), 'row');
    expect(row.textContent).toContain('Tour');
    expect(row.textContent).toContain('Gal');
    expect(row.textContent).toContain('Came');
    expect(row.textContent).toContain('Joined');
    await click(row);
    expect(onOpenTour).toHaveBeenCalledWith(expect.objectContaining({ id: 'T1' }));
  });

  it('lists tours and appointments together in time order', async () => {
    const { host } = mountDesk('receptionist', vi.fn(), {
      tours: [tour({ id: 'T1', starts_at: '2026-10-26T07:30:00Z', ends_at: '2026-10-26T07:40:00Z' })],
      appts: [appt('2026-10-26T08:00:00Z', '2026-10-26T09:00:00Z', { id: 'A2' }), appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z', { id: 'A1' })],
    });
    await settle();
    const ids = [...host.querySelectorAll('.desk-rows > [data-testid]')].map((n) => n.getAttribute('data-testid'));
    expect(ids).toEqual(['desk-appt-A1', 'desk-tour-T1', 'desk-appt-A2']);
  });

  it('New tour books and hands the tour to the owner to open', async () => {
    const { host, onOpenTour } = mountDesk();
    await settle();
    await openDeskTour(host);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    await settle();
    expect(onOpenTour).toHaveBeenCalledWith(expect.objectContaining({ id: 'T1' }));
  });

  it('a failed tours read still shows the failure beside a good appointments read, and drops the old tours', async () => {
    let fail = false;
    const t = tour();
    const call = serve({
      tours: [t],
      handlers: {
        listDeskRequests: () => ({ items: [] }),
        bookTour: () => t,
        tours: () => (fail ? { ok: false, network: true } : [t]),
      },
    });
    const host = render(
      <Providers me={en}>
        <DeskPage branchId="b1" role="receptionist" staff={powersOf('receptionist')} displayName={null} ownStaffId="R1" onOpenAppointment={vi.fn()} onOpenTour={vi.fn()} />
      </Providers>,
    );
    await settle();
    expect(host.querySelector('[data-testid="desk-tour-T1"]')).not.toBeNull();
    expect(host.querySelector('.desk-today [role="alert"]')).toBeNull();
    fail = true;
    await openDeskTour(host);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    await click(must(buttonByText(dialog()!, 'Book tour'), 'Book'));
    await settle();
    expect(callsOf(call, 'tours').length).toBeGreaterThan(1);
    expect(host.querySelector('.desk-today [role="alert"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="desk-tour-T1"]')).toBeNull();
  });
});

describe('the New tour dialog, type and giver fields', () => {
  it('the_required_fields_are_starred_and_the_optional_ones_are_not', async () => {
    serve({ handlers: { bookTour: () => tour() } });
    const host = mount('manager', 'M1');
    await settle();
    await open(host);
    expectStarred(field('input[data-tour-name]'));
    expectStarred(field('input[type="tel"]'));
    expectStarred(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver'));
    expectNotStarred(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="book-type"]'), 'type'));
    expectNotStarred(field('input[type="date"]'));
    expectNotStarred(field('input[type="time"]'));
  });

  it('a_giver_select_with_nobody_to_choose_has_no_star', async () => {
    serve({ handlers: { tourGivers: () => [] } });
    const host = mount('manager', 'M1');
    await settle();
    await open(host);
    const giver = must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver');
    expect(giver.disabled).toBe(true);
    expectNotStarred(giver);
  });

  it('the_giver_select_is_under_the_type_field', async () => {
    serve({ handlers: { bookTour: () => tour() } });
    const host = mount('manager', 'M1');
    await settle();
    await open(host);
    const form = must(dialog()?.querySelector('form'), 'form');
    const fields = [...form.querySelectorAll('[data-testid="book-type"], [data-testid="tour-giver"], input[data-tour-name]')];
    expect(fields.map((x) => x.getAttribute('data-testid') ?? 'name')).toEqual(['book-type', 'tour-giver', 'name']);
    expect(form.querySelector('[data-testid="tour-giver"]')?.closest('label')?.textContent).toContain('Staff member');
  });

  it('book_is_disabled_until_a_giver_is_chosen', async () => {
    serve({ handlers: { bookTour: () => tour() } });
    const host = mount('manager', 'M1');
    await settle();
    await open(host);
    await typeInto(field('input[data-tour-name]'), 'Gal');
    await typeInto(field('input[type="tel"]'), '0501234567');
    const book = () => must(buttonByText(dialog()!, 'Book tour'), 'Book');
    expect(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver').value).toBe('');
    expect(book().disabled).toBe(true);
    await selectOption(must(dialog()?.querySelector<HTMLSelectElement>('[data-testid="tour-giver"]'), 'giver'), 'R2');
    expect(book().disabled).toBe(false);
  });
});

