import { powersOf } from '../powers';
import { act } from 'react';
import type { Appointment } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PROVIDERS } from '../appointments/bookFixtures';
import { render } from '../helpers';
import { appt, flush, installApi } from './fakeApi';

export const en = { language: 'en', form_of_address: null } as const;
export const ACCOUNT = 'acc1';

type Q = { from: string; to: string; provider_staff_id?: string };
export const inRange = (a: Appointment, q: Q) =>
  a.starts_at >= q.from && a.starts_at < q.to && (!q.provider_staff_id || a.provider.staff_id === q.provider_staff_id);

/** An appointment of `name` starting at the given instant, one hour long, with provider `staff` (default S1). */
export function at(startsAt: string, name: string, staff = 'S1', over: Partial<Appointment> = {}): Appointment {
  const end = new Date(Date.parse(startsAt) + 3_600_000).toISOString().replace('.000Z', 'Z');
  return appt(startsAt, end, {
    member: { id: `m-${name}`, display_name: name },
    provider: { staff_id: staff, display_name: staff === 'S1' ? 'Dana' : 'Omer', kind: 'trainer' },
    ...over,
  });
}

/** The fake server: a calendar that filters by range and provider, an upcoming list, and the providers. */
export function serve(all: Appointment[]) {
  return installApi({
    calendar: (_b, _r, q) => all.filter((a) => inRange(a, q as Q)),
    appointments: (_b, _r, q) => {
      const staff = (q as { provider_staff_id?: string }).provider_staff_id;
      return { data: all.filter((a) => !staff || a.provider.staff_id === staff), page: { has_more: false, next_cursor: null } };
    },
    providers: () => PROVIDERS.slice(0, 2),
    observances: () => ({ observances: [] }),
    appointment: (_b, id) => all.find((a) => a.id === id),
  });
}

export function mount(props: Partial<Parameters<typeof CalendarPage>[0]> = {}) {
  return render(
    <Providers me={en}>
      <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-15" accountId={ACCOUNT} staff={powersOf(props.role ?? props.roles?.[0] ?? 'manager')} {...props} />
    </Providers>,
  );
}

export const viewButton = (host: ParentNode, v: string) => host.querySelector<HTMLButtonElement>(`.cal-seg [data-view="${v}"]`);
export async function chooseView(host: ParentNode, v: string) {
  const b = viewButton(host, v);
  if (!b) throw new Error(`no ${v} button`);
  await act(async () => void b.click());
  await flush();
}
export const cell = (host: ParentNode, day: string) => host.querySelector<HTMLElement>(`[data-month-cell="${day}"]`);
export const chipsIn = (host: ParentNode, day: string) => [...(cell(host, day)?.querySelectorAll<HTMLElement>('[data-appt]') ?? [])];
