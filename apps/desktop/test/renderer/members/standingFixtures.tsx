import { powersOf } from '../powers';
import { act } from 'react';
import { Temporal } from 'temporal-polyfill';
import { vi } from 'vitest';
import type { Member, StandingSeries } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { en, member, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { render } from '../helpers';

// Shared by standing.test.tsx and standing.tz.test.tsx: a member page for a viewer with a stubbed series list.

/** "Today" is 20 October 2026 in Asia/Jerusalem; the polyfill's clock does not follow the faked Date. */
export function freezeToday() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
  vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.from('2026-10-20T08:00:00Z'));
}

export const slot = (weekday: number, local_time: string, duration_minutes = 60) => ({
  id: `sl-${weekday}-${local_time}`,
  weekday,
  local_time,
  duration_minutes,
});

export const series = (id: string, over: Partial<StandingSeries> = {}): StandingSeries =>
  ({
    id,
    version: 3,
    member_id: 'M1',
    member_name: 'Dana Levi',
    partner_member_id: null,
    partner_name: null,
    appointment_type_id: 'T1',
    books_from: '2026-10-01',
    state: 'active',
    stop_reason: null,
    slots: [slot(0, '19:00')],
    occurrences: [],
    ...over,
  }) as StandingSeries;

export type Role = 'manager' | 'receptionist' | 'consultant' | 'trainer' | 'vice_manager' | 'fitness_manager';

export function mountStanding(
  role: Role,
  opts: { over?: Partial<Member>; list?: StandingSeries[]; own?: string; handlers?: Record<string, Handler>; noChargeCancel?: boolean } = {},
) {
  let list = opts.list ?? [];
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', ...opts.over }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => list,
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    ...opts.handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={powersOf(role)} ownStaffId={opts.own ?? 'S1'} selectedId="M1" noChargeCancel={opts.noChargeCancel} />
    </Providers>,
  );
  return {
    host,
    call,
    /** What the next read of the series list returns (another device changed it). */
    setList: (next: StandingSeries[]) => {
      list = next;
    },
  };
}

export const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);

/** Picks an option of a <select> the way the user does. */
export async function choose(el: Element | null, value: string) {
  if (!(el instanceof HTMLSelectElement)) throw new Error('select not found');
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
