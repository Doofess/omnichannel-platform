import { useCallback, useEffect, useRef, useState } from 'react';
import type { Appointment } from '@omni/api-contract';
import { failureOf, type Failure } from '../app/failure';
import { fetchAppointment, type ActingRole } from '../calendar/api';

/**
 * The appointment as the server has it now. It reads on mount and again on `reread()` (after a VERSION_CONFLICT, after
 * a write). Until the first read answers, `fresh` is null, so no dialog sends a version or an action list it has not
 * just read (the row a calendar block carries may be stale). A read that was overtaken by a newer one, or that arrives
 * after the owner unmounted, is dropped.
 */
export function useFreshAppointment(branchId: string, id: string, role: ActingRole) {
  const [fresh, setFresh] = useState<Appointment | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const reread = useCallback(async (): Promise<Appointment | null> => {
    const n = ++seq.current;
    const r = await fetchAppointment(branchId, id, role);
    if (n !== seq.current) return null;
    setFailure(failureOf(r));
    if (r.ok) setFresh(r.data);
    return r.ok ? r.data : null;
  }, [branchId, id, role]);

  useEffect(() => {
    setFresh(null);
    setFailure(null);
    void reread();
    return () => {
      seq.current += 1;
    };
  }, [reread]);

  return { fresh, failure, reread };
}
