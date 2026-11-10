import { useCallback, useMemo, useState } from 'react';
import type { AppointmentType } from '@omni/api-contract';

const KEY = 'omni.typeFilter.';

/** The fixed id of the Tours chip (receptionists and managers): it hides and shows tours like an appointment type. */
export const TOURS_FILTER_ID = '__tours';

// Storage can be blocked or missing; the choice then lasts for this run only.
function read(accountId: string): string[] {
  try {
    const raw = localStorage.getItem(KEY + accountId);
    const v: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function write(accountId: string, hidden: readonly string[]): void {
  try {
    localStorage.setItem(KEY + accountId, JSON.stringify(hidden));
  } catch {
    // The choice still applies for this run.
  }
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The appointment types this account hid on this PC (D260). `types` are the ones the acting role can see; stored ids
 * that are not among them are ignored, a type that is new starts visible, and the last visible type cannot be hidden.
 */
export function useTypeFilter(
  accountId: string | undefined,
  types: readonly Pick<AppointmentType, 'id'>[],
): { hidden: ReadonlySet<string>; toggle: (typeId: string) => void } {
  const [stored, setStored] = useState<{ accountId: string | undefined; ids: string[] }>(() => ({
    accountId,
    ids: accountId === undefined ? [] : read(accountId),
  }));
  const ids = stored.accountId === accountId ? stored.ids : accountId === undefined ? [] : read(accountId);
  const known = useMemo(() => types.map((t) => t.id), [types]);
  const hidden = useMemo(() => {
    const h = new Set(ids.filter((id) => known.includes(id)));
    return h.size >= known.length ? NONE : h; // nothing visible would leave an empty calendar: show all
  }, [ids, known]);

  const toggle = useCallback(
    (typeId: string) => {
      if (!known.includes(typeId)) return;
      const next = new Set(hidden);
      if (next.has(typeId)) next.delete(typeId);
      else if (known.length - next.size > 1) next.add(typeId);
      else return; // the last visible type stays on
      // Ids this role does not see stay stored, so another role's choice is not lost.
      const keep = ids.filter((id) => !known.includes(id));
      const out = [...keep, ...known.filter((id) => next.has(id))];
      setStored({ accountId, ids: out });
      if (accountId !== undefined) write(accountId, out);
    },
    [accountId, hidden, ids, known],
  );
  return { hidden, toggle };
}
