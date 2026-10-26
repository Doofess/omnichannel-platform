import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import type { ActingRole } from '@omni/api-client';

export type CalendarView = 'day' | 'week' | 'month' | 'list';
const VIEWS: readonly CalendarView[] = ['day', 'week', 'month', 'list'];

const storageKey = (role: ActingRole) => `calendarView.${role}`;
const defaultView = (role: ActingRole): CalendarView => (role === 'member' ? 'list' : 'day');
const isView = (v: unknown): v is CalendarView => VIEWS.includes(v as CalendarView);

/**
 * The remembered calendar view per acting role. An unknown stored value (say from a later version) or a storage
 * failure falls back to the role's default, and never blocks the screen. `ready` turns true once the read settled.
 */
export function useCalendarView(role: ActingRole): [CalendarView, (v: CalendarView) => void, boolean] {
  // The stored value belongs to the role it was read for, so a role switch never shows the previous role's choice.
  const [stored, setStored] = useState<{ role: ActingRole; view: CalendarView | null } | null>(null);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(storageKey(role))
      .then((v) => alive && setStored({ role, view: isView(v) ? v : null }))
      .catch(() => alive && setStored({ role, view: null }));
    return () => {
      alive = false;
    };
  }, [role]);
  const set = useCallback(
    (v: CalendarView) => {
      setStored({ role, view: v });
      void AsyncStorage.setItem(storageKey(role), v).catch(() => {});
    },
    [role],
  );
  const ready = stored?.role === role;
  return [ready && stored.view ? stored.view : defaultView(role), set, ready];
}
