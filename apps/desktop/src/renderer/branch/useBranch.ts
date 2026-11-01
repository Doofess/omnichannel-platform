import type { BranchInfo, StaffCard, TeamMember } from '@omni/api-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { failureOf, type Failure } from '../app/failure';
import { card as readCard, myCard, publicBranch, team as readTeam, type ActingRole, type BridgeResult } from './api';

// An expired picture may re-read its data once; the read-again's own pictures expiring too must not start another,
// so a new expiry-driven read waits this long after the last one. The links live 15 minutes, so a window left open
// still recovers.
const EXPIRY_COOLDOWN_MS = 60_000;

/**
 * One read that is repeated by `reload()`. A reload keeps showing the last answer until the new one arrives; an
 * answer overtaken by a newer read, or arriving after unmount, is dropped; another `key` clears the answer.
 */
function useRead<T>(key: string | null, read: () => Promise<BridgeResult<T>>) {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const shown = useRef<string | null>(null);
  const readRef = useRef(read);
  readRef.current = read;

  useEffect(() => {
    if (shown.current !== key) {
      shown.current = key;
      setData(null);
    }
    setFailure(null);
    if (key === null) return;
    const mine = ++seq.current;
    void readRef.current().then((r) => {
      if (mine !== seq.current) return;
      if (r.ok) setData(r.data);
      else setFailure(failureOf(r));
    });
    return () => {
      seq.current += 1;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, failure, reload };
}

/**
 * What a `RemoteImage`'s `onExpired` should call (Review Focus 2): the owner's `reload`, at most once per cooldown, so
 * several pictures expiring together read once and a read-again whose links are bad too does not loop.
 */
export function useExpiryReload(reload: () => void): () => void {
  const last = useRef<number | null>(null);
  return useCallback(() => {
    const now = Date.now();
    if (last.current !== null && now - last.current < EXPIRY_COOLDOWN_MS) return;
    last.current = now;
    reload();
  }, [reload]);
}

/** The branch page (readable before sign-in; the phone's `useBranchInfo`). */
export function useBranch(branchId: string): { info: BranchInfo | null; failure: Failure | null; reload: () => void } {
  const { data, failure, reload } = useRead(branchId, () => publicBranch(branchId));
  return { info: data, failure, reload };
}

/** The team, one row per trainer or consultant. Needs the acting role. */
export function useTeam(branchId: string, role: ActingRole | null) {
  const { data, failure, reload } = useRead<TeamMember[]>(role ? `${branchId}|${role}` : null, () => readTeam(branchId, role!));
  return { members: data, failure, reload };
}

/** One staff card, as the acting role may see it. `staffId` null reads nothing. */
export function useCard(branchId: string, staffId: string | null, role: ActingRole | null) {
  const { data, failure, reload } = useRead<StaffCard>(staffId && role ? `${branchId}|${staffId}|${role}` : null, () => readCard(branchId, staffId!, role!));
  return { card: data, failure, reload };
}

/**
 * The caller's own card id (the phone's `useMyCard`). NOT_FOUND means they have no card here (not a trainer or
 * consultant), so `staffId` is null once `ready`. Who the viewer is waits for this, so a manager's own card never
 * flashes the manager view.
 */
export function useOwnCard(branchId: string, role: ActingRole | null) {
  const { data, failure, reload } = useRead<StaffCard>(role ? `${branchId}|${role}` : null, () => myCard(branchId, role!));
  const notFound = failure?.kind === 'problem' && failure.code === 'NOT_FOUND';
  const status = data || notFound ? 'ready' : failure ? 'failed' : 'loading';
  return { status, staffId: data?.staff_id ?? null, failure: notFound ? null : failure, reload } as const;
}
