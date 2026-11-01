import type { FreeWindow } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { pilotBranchId } from '../env';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { startsByDay } from './slots';
import { addDays, rangeOf, todayLocal, type PlainDate } from './time';

/** The week query's parameters without the range: the probe asks the same question over the next 30 days. */
export type AvailabilityParams = {
  provider_staff_id: string;
  appointment_type_id: string;
  member_id?: string;
  duration_minutes?: number;
  exclude_appointment_id?: string;
};

type State = { key: string; done: boolean; jumped: boolean; noneSoon: boolean };

/**
 * Opens the booking, move and hand-off screens on the first week that has a bookable start (ruling 4). One extra
 * availability query over today ... today + 29 (a 30-day span, under the server's 31-day cap). It is armed until its
 * first answer or until the person presses a week button or picks a day (`disarm`); after that nothing moves the
 * week. A new `armKey` (provider|type|member) arms it again. `filter` keeps the windows the screen offers.
 */
export function useFirstFreeWeek(opts: {
  enabled: boolean;
  params: AvailabilityParams | null;
  durationMinutes: number;
  armKey: string;
  shownWeekStart: PlainDate;
  onJump: (d: PlainDate) => void;
  filter?: (w: FreeWindow) => boolean;
}): { jumped: boolean; noneSoon: boolean; disarm: () => void } {
  const { enabled, params, durationMinutes, armKey, shownWeekStart, onJump, filter } = opts;
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const today = useMemo(() => todayLocal(), []);
  const fresh = (key: string): State => ({ key, done: false, jumped: false, noneSoon: false });
  const [stored, setStored] = useState<State>(() => fresh(armKey));
  // A state from an earlier key is not this one's: the key change arms again.
  const state = stored.key === armKey ? stored : fresh(armKey);
  useEffect(() => {
    setStored((cur) => (cur.key === armKey ? cur : fresh(armKey)));
  }, [armKey]);

  const { from, to } = rangeOf(today, addDays(today, 29));
  const probe = useQuery({
    queryKey: ['availability', 'first-free', branchId, role, params, from],
    enabled: enabled && params !== null && role !== null && !state.done,
    queryFn: () => api.availability(branchId, role!, { ...params!, from, to }),
    staleTime: 0,
  });

  const data = probe.data;
  useEffect(() => {
    if (state.done || !data) return;
    const windows = filter ? data.free_windows.filter(filter) : data.free_windows;
    const first = [...startsByDay(windows, durationMinutes, Temporal.Now.instant()).keys()].sort()[0];
    if (first === undefined) {
      setStored({ key: armKey, done: true, jumped: false, noneSoon: true });
      return;
    }
    const day = Temporal.PlainDate.from(first);
    const inShown = Temporal.PlainDate.compare(day, shownWeekStart) >= 0 && Temporal.PlainDate.compare(day, shownWeekStart.add({ days: 6 })) <= 0;
    setStored({ key: armKey, done: true, jumped: !inShown, noneSoon: false });
    if (!inShown) onJump(day);
  }, [state.done, data, filter, durationMinutes, armKey, shownWeekStart, onJump]);

  const disarm = useCallback(() => setStored((cur) => ({ ...(cur.key === armKey ? cur : fresh(armKey)), done: true, jumped: false })), [armKey]);
  return { jumped: state.jumped, noneSoon: state.noneSoon, disarm };
}
