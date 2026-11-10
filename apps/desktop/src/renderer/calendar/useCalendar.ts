import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Observance, Provider, Tour } from '@omni/api-contract';
import { capRange, rangeOf, weekOf, weeksOfMonth, type PlainDate } from '@omni/client-core';
import { failureOf, type Failure } from '../app/failure';
import { fetchToursOver, fetchTourGivers } from '../tours/api';
import type { Giver } from './ProviderFilter';
import { fetchCalendar, fetchMyCard, fetchObservances, fetchProviders, type ActingRole } from './api';

export { failureOf, useFailureText, type Failure } from '../app/failure';

/** Trainers and consultants see their own appointments; receptionists and managers see everyone's. */
export const isScoped = (role: ActingRole | null): boolean => role === 'trainer' || role === 'consultant';

type Loaded<T> = { key: string; value: T } | null;

/** What the calendar reads: a week, the month grid (whole weeks, Sunday first), or nothing (the list reads for itself). */
export type Span = 'week' | 'month' | 'list';

const byStart = (a: Appointment, b: Appointment) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** One calendar read of a period. A long period (the 35 to 42 day month grid) goes in requests inside the server's cap, joined here. */
async function fetchPeriod(branchId: string, role: ActingRole, range: { from: string; to: string }, staffId: string | null) {
  const parts = await Promise.all(
    capRange(range).map((r) => fetchCalendar(branchId, role, { ...r, ...(staffId ? { provider_staff_id: staffId } : {}) })),
  );
  const failed = parts.find((p) => !p.ok);
  if (failed) return failed;
  const byId = new Map(parts.flatMap((p) => (p.ok ? p.data : [])).map((a) => [a.id, a]));
  return { ok: true as const, data: [...byId.values()].sort(byStart) };
}

/**
 * Loads the company calendar for the visible period (`span`: a week for day and week views, the whole month grid for
 * the month view, none for the list), the providers for the filter and the period's holidays. `providerId` null means all providers. A scoped role is held back until its own staff id is known, so it
 * never briefly shows other people's appointments.
 */
export function useCalendar(opts: { branchId: string; role: ActingRole | null; day: PlainDate; providerId: string | null; ownStaffId?: string | undefined; span?: Span; seesTours?: boolean }) {
  const { branchId, role, day, providerId, ownStaffId, span = 'week', seesTours = false } = opts;
  const scoped = isScoped(role);
  const monthKey = `${day.year}-${day.month}`;
  const days = useMemo(
    () => (span === 'month' ? weeksOfMonth(day.year, day.month).flat() : weekOf(day)),
    [span, span === 'month' ? monthKey : day.toString()], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const first = days[0]!.toString();
  const last = days[days.length - 1]!.toString();

  const [ownId, setOwnId] = useState<Loaded<string>>(null);
  const [calendar, setCalendar] = useState<Loaded<Appointment[]>>(null);
  const [providers, setProviders] = useState<Loaded<Provider[]>>(null);
  const [tours, setTours] = useState<Loaded<Tour[]>>(null);
  const [givers, setGivers] = useState<Loaded<Giver[]>>(null);
  const [observances, setObservances] = useState<Loaded<Observance[]>>(null);
  const [failures, setFailures] = useState<Record<string, Failure | null>>({});
  const setFailure = (source: string, f: Failure | null) => setFailures((cur) => ({ ...cur, [source]: f }));
  const [reloadTick, setReloadTick] = useState(0);
  const reload = useCallback(() => setReloadTick((n) => n + 1), []);
  const seq = useRef({ card: 0, calendar: 0, providers: 0, observances: 0, tours: 0, givers: 0 });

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
  const calendarKey = `${branchId}|${role}|${span}|${first}|${staffId ?? ''}`;
  const ready = role !== null && span !== 'list' && (!scoped || staffId !== null);
  useEffect(() => {
    if (!role || !ready) return;
    const n = ++seq.current.calendar;
    void fetchPeriod(branchId, role, rangeOf(days[0]!, days[days.length - 1]!), staffId).then((r) => {
      if (n !== seq.current.calendar) return;
      setFailure('calendar', failureOf(r));
      if (r.ok) setCalendar({ key: calendarKey, value: r.data });
    });
  }, [calendarKey, ready, reloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tours (D380): only an acting role with tours.read asks, and only for the days the grid shows, following the cursor.
  const toursKey = `${branchId}|${role}|${span}|${first}|${providerId ?? ''}`;
  const wantsTours = seesTours && role !== null && !scoped && span !== 'list';
  useEffect(() => {
    if (!role || !wantsTours) return;
    const n = ++seq.current.tours;
    void fetchToursOver(branchId, role, rangeOf(days[0]!, days[days.length - 1]!), providerId).then((r) => {
      if (n !== seq.current.tours) return;
      setFailure('tours', failureOf(r));
      if (r.ok) setTours({ key: toursKey, value: r.data });
    });
  }, [toursKey, wantsTours, reloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // The receptionists who give tours: extra entries of the provider filter.
  const giversKey = `${branchId}|${role}`;
  const wantsGivers = seesTours && role !== null && !scoped;
  useEffect(() => {
    if (!role || !wantsGivers) return;
    const n = ++seq.current.givers;
    void fetchTourGivers(branchId, role).then((r) => {
      if (n !== seq.current.givers) return;
      if (r.ok) setGivers({ key: giversKey, value: r.data });
    });
  }, [giversKey, wantsGivers]); // eslint-disable-line react-hooks/exhaustive-deps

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
    /** The tours of the shown period; empty when the role does not see tours or until they are read. */
    tours: tours?.key === toursKey && wantsTours ? tours.value : [],
    givers: givers?.key === giversKey && wantsGivers ? givers.value : [],
    observances: observances?.key === observancesKey ? observances.value : [],
    failures: Object.values(failures).filter((f): f is Failure => f !== null),
    /** Counts the reads asked for so far: the list reads again when it changes. */
    refresh: reloadTick,
    /** Reads the visible period again (after a write). The old week stays on screen until the answer arrives. */
    reload,
  };
}
