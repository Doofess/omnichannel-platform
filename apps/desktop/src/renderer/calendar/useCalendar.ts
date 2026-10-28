import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Observance, Provider } from '@omni/api-contract';
import { rangeOf, weekOf, type PlainDate } from '@omni/client-core';
import { failureOf, type Failure } from '../app/failure';
import { fetchCalendar, fetchMyCard, fetchObservances, fetchProviders, type ActingRole } from './api';

export { failureOf, useFailureText, type Failure } from '../app/failure';

/** Trainers and consultants see their own appointments; receptionists and managers see everyone's. */
export const isScoped = (role: ActingRole | null): boolean => role === 'trainer' || role === 'consultant';

type Loaded<T> = { key: string; value: T } | null;

/**
 * Loads one week of the company calendar (both views draw from it), the providers for the filter and the week's
 * holidays. `providerId` null means all providers. A scoped role is held back until its own staff id is known, so it
 * never briefly shows other people's appointments.
 */
export function useCalendar(opts: { branchId: string; role: ActingRole | null; day: PlainDate; providerId: string | null; ownStaffId?: string | undefined }) {
  const { branchId, role, day, providerId, ownStaffId } = opts;
  const scoped = isScoped(role);
  const days = useMemo(() => weekOf(day), [day.toString()]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = days[0]!.toString();
  const last = days[6]!.toString();

  const [ownId, setOwnId] = useState<Loaded<string>>(null);
  const [calendar, setCalendar] = useState<Loaded<Appointment[]>>(null);
  const [providers, setProviders] = useState<Loaded<Provider[]>>(null);
  const [observances, setObservances] = useState<Loaded<Observance[]>>(null);
  const [failures, setFailures] = useState<Record<string, Failure | null>>({});
  const setFailure = (source: string, f: Failure | null) => setFailures((cur) => ({ ...cur, [source]: f }));
  const [reloadTick, setReloadTick] = useState(0);
  const reload = useCallback(() => setReloadTick((n) => n + 1), []);
  const seq = useRef({ card: 0, calendar: 0, providers: 0, observances: 0 });

  const cardKey = `${branchId}|${role}`;
  useEffect(() => {
    if (!role || !scoped || ownStaffId) return;
    const n = ++seq.current.card;
    void fetchMyCard(branchId, role).then((r) => {
      if (n !== seq.current.card) return;
      setFailure('card', failureOf(r));
      if (r.ok) setOwnId({ key: cardKey, value: r.data.staff_id });
    });
  }, [cardKey, ownStaffId]); // eslint-disable-line react-hooks/exhaustive-deps

  const staffId = scoped ? (ownStaffId ?? (ownId?.key === cardKey ? ownId.value : null)) : providerId;
  const calendarKey = `${branchId}|${role}|${first}|${staffId ?? ''}`;
  const ready = role !== null && (!scoped || staffId !== null);
  useEffect(() => {
    if (!role || !ready) return;
    const n = ++seq.current.calendar;
    const range = rangeOf(days[0]!, days[6]!);
    void fetchCalendar(branchId, role, { ...range, ...(staffId ? { provider_staff_id: staffId } : {}) }).then((r) => {
      if (n !== seq.current.calendar) return;
      setFailure('calendar', failureOf(r));
      if (r.ok) setCalendar({ key: calendarKey, value: r.data });
    });
  }, [calendarKey, ready, reloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const providersKey = `${branchId}|${role}`;
  const wantsProviders = role !== null && !scoped;
  useEffect(() => {
    if (!role || !wantsProviders) return;
    const n = ++seq.current.providers;
    void fetchProviders(branchId, role).then((r) => {
      if (n !== seq.current.providers) return;
      setFailure('providers', failureOf(r));
      if (r.ok) setProviders({ key: providersKey, value: r.data });
    });
  }, [providersKey, wantsProviders]); // eslint-disable-line react-hooks/exhaustive-deps

  const observancesKey = `${first}|${last}`;
  useEffect(() => {
    if (role === null) return;
    const n = ++seq.current.observances;
    void fetchObservances(first, last).then((r) => {
      if (n !== seq.current.observances) return;
      setFailure('observances', failureOf(r));
      if (r.ok) setObservances({ key: observancesKey, value: r.data.observances });
    });
  }, [observancesKey, role === null]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    days,
    scoped,
    /** The caller's own staff id: from `me` or, when that is absent, read from the card; null until known. */
    ownStaffId: ownStaffId ?? (ownId?.key === cardKey ? ownId.value : null),
    /** null while the week is loading (also when the filter or week changed and the new answer is not in yet). */
    appts: calendar?.key === calendarKey ? calendar.value : null,
    providers: providers?.key === providersKey ? providers.value : [],
    observances: observances?.key === observancesKey ? observances.value : [],
    failures: Object.values(failures).filter((f): f is Failure => f !== null),
    /** Reads the visible week again (after a write). The old week stays on screen until the answer arrives. */
    reload,
  };
}
