import type { Observance } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Temporal } from 'temporal-polyfill';
import { useApi } from '../session/api';
import { isKnownObservance } from './observanceText';

const STALE = 24 * 60 * 60 * 1000;
const NONE: Observance[] = [];

/**
 * Israeli holidays and memorial days for a civil-date range (plan 22, D212), display only. `byDay` lists the
 * observances that cover each day inside [from, to] (a span is listed on every one of its days; a span that began
 * before `from` still counts from `from`); `spans` are the multi-day ones, for a bar. Dates are Asia/Jerusalem civil
 * days as text, so nothing here reads a clock or a zone.
 */
export function useObservances(from: string, to: string, enabled = true) {
  const api = useApi();
  const q = useQuery({
    queryKey: ['observances', from, to],
    queryFn: async () => (await api.observances(from, to)).observances,
    enabled,
    staleTime: STALE,
  });
  const data = q.data ?? NONE;
  const list = useMemo(() => data.filter(isKnownObservance), [data]);
  return useMemo(() => {
    const byDay = new Map<string, Observance[]>();
    const spans: Observance[] = [];
    for (const o of list) {
      if (o.ends_on > o.starts_on) spans.push(o);
      let d = Temporal.PlainDate.from(o.starts_on < from ? from : o.starts_on);
      const last = o.ends_on > to ? to : o.ends_on;
      for (; d.toString() <= last; d = d.add({ days: 1 })) {
        const key = d.toString();
        byDay.set(key, [...(byDay.get(key) ?? []), o]);
      }
    }
    return { byDay, spans };
  }, [list, from, to]);
}
