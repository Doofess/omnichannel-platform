import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { dialogOf, must } from '../appointments/bookFixtures';
import { flush } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { calls, choose, freezeToday, mountStanding, series } from './standingFixtures';

// Standing times grey the couples type the member cannot use (D410, D472): the member's own zero couples first, then
// the partner's. A series being changed keeps its type.
beforeEach(() => {
  stubMatchMedia(() => false);
  freezeToday();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const credit = (available: number) => ({ available, expired_unused: 0, override_consumptions: 0, bought: available > 0 });
const linked = (over: Partial<Member> = {}): Partial<Member> => ({
  couple_id: 'c1',
  couples_credit: credit(2),
  partner: { member_id: 'M2', display_name: 'Eli', couples_available: 3 } as never,
  ...over,
});

const pencil = (scope: ParentNode, name: string) => click(must(scope.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`), `pencil ${name}`));
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const section = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-testid="section-standing"]'), 'standing section');
async function openOn(host: HTMLElement, button: string, title: string) {
  await flush();
  await (button === 'Edit' ? pencil(section(host), button) : press(section(host), button));
  await flush();
  return must(dialogOf(host, title), `dialog ${title}`);
}
const chip = (d: ParentNode, text: string) => must(buttonByText(d, text), `chip ${text}`) as HTMLButtonElement;
const reasonOf = (d: ParentNode, el: HTMLElement) => {
  const id = el.getAttribute('aria-describedby');
  expect(id).toBeTruthy();
  return must(d.querySelector<HTMLElement>(`[id="${id}"]`), 'reason line').textContent;
};

describe('the standing-time type (D410, D472)', () => {
  it('couples_chip_is_disabled_with_reason_for_a_linked_member_at_zero', async () => {
    const { host } = mountStanding('trainer', { over: linked({ couples_credit: credit(0) }) });
    const d = await openOn(host, 'Add a standing time', 'Add a standing time');
    const couples = chip(d, 'Couples session');
    expect(couples.disabled).toBe(true);
    expect(reasonOf(d, couples)).toBe('Couples workouts left: 0');
    expect(chip(d, 'Personal session').getAttribute('aria-pressed')).toBe('true');
    expect(chip(d, 'Personal session').disabled).toBe(false);
  });

  it('couples_chip_is_disabled_with_the_partner_reason_when_the_partner_is_at_zero', async () => {
    const { host } = mountStanding('trainer', {
      over: linked({ partner: { member_id: 'M2', display_name: 'Eli', couples_available: 0 } as never }),
    });
    const d = await openOn(host, 'Add a standing time', 'Add a standing time');
    const couples = chip(d, 'Couples session');
    expect(couples.disabled).toBe(true);
    expect(reasonOf(d, couples)).toBe('Their partner has no couples workouts left.');
  });

  it('a_series_change_keeps_its_type', async () => {
    const { host, call } = mountStanding('trainer', {
      over: linked({ couples_credit: credit(0) }),
      list: [series('sr1', { appointment_type_id: 'T3' })],
      handlers: { changeSeries: () => ({ series: series('sr1', { appointment_type_id: 'T3', version: 4 }), occurrences: [] }) },
    });
    const d = await openOn(host, 'Edit', 'Edit');
    expect(must(d.querySelector('[data-testid="series-type-fixed"]'), 'fixed type').textContent).toBe('Couples session');
    expect(d.querySelector('[aria-describedby]')).toBeNull();
    await choose(d.querySelector('select[aria-label="Time 1"]'), '20:00');
    await press(d, 'Save');
    await flush();
    expect(calls(call, 'changeSeries')).toHaveLength(1);
  });
});
