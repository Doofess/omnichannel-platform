import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';
import { PX_PER_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { cleanup, stubMatchMedia } from '../helpers';
import { dialogOf, installBookApi, mountCalendar, TYPES, clickColumn } from '../appointments/bookFixtures';
import { appt, flush } from './fakeApi';
import { chipsIn, chooseView } from './viewsFixtures';

const KEY = 'omni.typeFilter.acc1';
const PT = { id: 'T1', name_he: 'Personal session', name_en: 'Personal session', color: '#000000' };
const CM = { id: 'T2', name_he: 'Counselling meeting', name_en: 'Counselling meeting', color: '#000000' };

const hour = (h: number, day = '2026-10-26') => `${day}T${String(h).padStart(2, '0')}:00:00Z`;
const make = (id: string, h: number, type: typeof PT, name: string, day?: string): Appointment =>
  appt(hour(h, day), hour(h + 1, day), { id, type, member: { id: `m-${id}`, display_name: name } });

const bar = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="type-filter"]');
const chip = (host: ParentNode, id: string) => host.querySelector<HTMLButtonElement>(`[data-type-chip="${id}"]`);
const toggle = async (host: ParentNode, id: string) => {
  await act(async () => void chip(host, id)!.click());
  await flush();
};
const mount = async (props: Parameters<typeof mountCalendar>[0] = {}) => {
  const host = mountCalendar({ accountId: 'acc1', ...props });
  await flush();
  return host;
};
const blocks = (host: ParentNode) => [...host.querySelectorAll<HTMLElement>('.ab[data-appt]')].map((b) => b.dataset.appt);

const ALL = [make('P1', 7, PT, 'Avi'), make('C1', 9, CM, 'Bea'), make('P2', 11, PT, 'Cal')];

beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
  installBookApi({ calendar: () => ALL, appointments: () => ({ data: ALL, page: { has_more: false, next_cursor: null } }) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the appointment-type filter (D260)', () => {
  it('a manager sees one chip per enabled type and Tours; a receptionist sees the meetings chip and Tours', async () => {
    const host = await mount();
    expect([...bar(host)!.querySelectorAll('[data-type-chip]')].map((c) => c.textContent)).toEqual([
      'Personal session',
      'Counselling meeting',
      'Couples session',
      'Tours',
    ]);
    expect(chip(host, 'T1')!.getAttribute('aria-pressed')).toBe('true');
    cleanup();
    const reception = await mount({ roles: ['receptionist'] });
    expect([...bar(reception)!.querySelectorAll('[data-type-chip]')].map((c) => c.textContent)).toEqual(['Counselling meeting', 'Tours']);
  });

  it('a consultant sees every kind: the meetings they hold and the sessions they booked for trainees', async () => {
    const host = await mount({ roles: ['consultant'] });
    expect(bar(host)!.querySelectorAll('[data-type-chip]').length).toBe(3); // a consultant sees no tours, so no Tours chip
  });

  it('hiding personal training removes those blocks in week view and those chips in month view, and the +N more count follows', async () => {
    const many = [
      ...ALL,
      make('P3', 12, PT, 'Dov'),
      make('P4', 13, PT, 'Eli'),
    ];
    installBookApi({ calendar: () => many });
    const host = await mount();
    expect(blocks(host).sort()).toEqual(['C1', 'P1', 'P2', 'P3', 'P4']);
    await toggle(host, 'T1');
    expect(blocks(host)).toEqual(['C1']);
    expect(chip(host, 'T1')!.getAttribute('aria-pressed')).toBe('false');
    await chooseView(host, 'month');
    expect(chipsIn(host, '2026-10-26').map((c) => c.dataset.appt)).toEqual(['C1']);
    expect(host.querySelector('[data-more]')).toBeNull();
    await toggle(host, 'T1');
    expect(chipsIn(host, '2026-10-26')).toHaveLength(3);
    expect(host.querySelector('[data-more]')?.textContent).toBe('+2 more');
  });

  it('the list view follows the filter', async () => {
    const host = await mount();
    await chooseView(host, 'list');
    expect(host.querySelectorAll('[data-list-row]')).toHaveLength(3);
    await toggle(host, 'T1');
    expect([...host.querySelectorAll('[data-list-row]')].map((r) => (r as HTMLElement).dataset.appt)).toEqual(['C1']);
  });

  it('the last visible chip cannot be turned off', async () => {
    const host = await mount();
    await toggle(host, '__tours');
    await toggle(host, 'T1');
    await toggle(host, 'T3');
    await toggle(host, 'T2');
    expect(chip(host, 'T2')!.getAttribute('aria-pressed')).toBe('true');
    expect(blocks(host)).toEqual(['C1']);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['T1', 'T3', '__tours']);
  });

  it('the choice survives a remount; storage throwing shows all types; an unknown stored id is ignored', async () => {
    let host = await mount();
    await toggle(host, 'T1');
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['T1']);
    cleanup();
    host = await mount();
    expect(chip(host, 'T1')!.getAttribute('aria-pressed')).toBe('false');
    expect(blocks(host)).toEqual(['C1']);
    cleanup();

    localStorage.setItem(KEY, JSON.stringify(['gone', 'T2']));
    host = await mount();
    expect(chip(host, 'T2')!.getAttribute('aria-pressed')).toBe('false');
    expect(chip(host, 'T1')!.getAttribute('aria-pressed')).toBe('true');
    cleanup();

    const boom = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom);
    host = await mount();
    expect(blocks(host).sort()).toEqual(['C1', 'P1', 'P2']);
    await toggle(host, 'T1'); // a failed write still applies for this run
    expect(blocks(host)).toEqual(['C1']);
  });

  it('a slot click still opens booking with every type available', async () => {
    const host = await mount();
    await toggle(host, 'T1');
    await clickColumn(host, '2026-10-27', 3 * PX_PER_HOUR);
    const d = dialogOf(host)!;
    expect(d).not.toBeNull();
    expect(d.textContent).toContain('Personal session');
    expect(d.textContent).toContain('Counselling meeting');
  });
});
