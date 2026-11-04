import { useCallback, useEffect, useRef, useState } from 'react';
import { mayStandSeries, type StaffPowers } from '@omni/client-core/staff';
import type { Appointment, Member, Package, Provider, StandingSeries } from '@omni/api-contract';
import { failureOf, type Failure } from '../app/failure';
import { fetchAppointments, fetchMember } from '../appointments/api';
import { fetchProviders } from '../calendar/api';
import { listPackages, standingSeries, type ActingRole } from './api';

/**
 * A member as the server has it now, with their packages. It reads on mount and on `reload()`; every write dialog calls
 * `reload` after success and after a VERSION_CONFLICT (the phone's `refetchMemberOnConflict`), so the next press sends
 * the new version. An answer overtaken by a newer read, or arriving after unmount, is dropped. A reload keeps showing
 * the last member until the new one arrives.
 */
export function useMember(branchId: string, memberId: string, role: ActingRole) {
  const [member, setMember] = useState<Member | null>(null);
  const [packages, setPackages] = useState<Package[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const shown = useRef<string | null>(null);

  useEffect(() => {
    const mine = ++seq.current;
    if (shown.current !== memberId) {
      shown.current = memberId;
      setMember(null);
      setPackages(null);
    }
    setFailure(null);
    void (async () => {
      const r = await fetchMember(branchId, memberId, role);
      if (mine !== seq.current) return;
      if (!r.ok) {
        setFailure(failureOf(r));
        return;
      }
      setMember(r.data);
      // A kind's credit is null when the viewer may not read it; with none readable there is nothing to list.
      if (r.data.credit === null && r.data.couples_credit === null && r.data.counselling_credit === null) {
        setPackages([]);
        return;
      }
      const p = await listPackages(branchId, memberId, role);
      if (mine !== seq.current) return;
      if (p.ok) setPackages(p.data);
      else setFailure(failureOf(p));
    })();
    return () => {
      seq.current += 1;
    };
  }, [branchId, memberId, role, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { member, packages, failure, reload };
}

/**
 * The member's standing weekly times (D188): read, and requested, only by a manager and by the member's assigned
 * trainer. `profileId` is that trainer's enabled trainer profile.
 */
export function useStanding(branchId: string, role: ActingRole, ownStaffId: string | null | undefined, member: Member | null, staff: StaffPowers) {
  const trainerId = member?.assigned_trainer?.staff_id ?? null;
  const allowed = mayStandSeries(staff, role, ownStaffId ?? undefined, trainerId);
  const [series, setSeries] = useState<StandingSeries[] | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // False from each read's start until its answer: a dialog open on a series waits for it before it sends a version.
  const [fresh, setFresh] = useState(false);
  const shown = useRef('');

  useEffect(() => {
    // Another trainer, role or branch: the old list is not this member's. A reload of the same member keeps showing the
    // last list (and the open dialog its input) until the new one arrives.
    const scope = `${branchId}|${role}|${trainerId}|${allowed}`;
    if (shown.current !== scope) {
      shown.current = scope;
      setSeries(null);
      setProfileId(null);
    }
    setFailure(null);
    setFresh(false);
    if (!allowed || !trainerId) return;
    let live = true;
    void (async () => {
      const pr = await fetchProviders(branchId, role);
      if (!live) return;
      if (!pr.ok) return setFailure(failureOf(pr));
      const id = pr.data.find((p) => p.id === trainerId)?.provider_profiles.find((x) => x.kind === 'trainer' && x.enabled)?.id ?? null;
      setProfileId(id);
      if (!id) {
        setSeries([]);
        return setFresh(true);
      }
      const r = await standingSeries(branchId, id, role);
      if (!live) return;
      if (r.ok) {
        setSeries(r.data);
        setFresh(true);
      } else setFailure(failureOf(r));
    })();
    return () => {
      live = false;
    };
  }, [branchId, role, allowed, trainerId, member]);

  return { allowed, profileId, series, fresh, failure };
}

/** The member's next appointments, as the phone's `useMemberUpcoming` reads them; read again when the member is. */
export function useUpcoming(branchId: string, memberId: string, role: ActingRole, member: Member | null) {
  const [rows, setRows] = useState<Appointment[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    void fetchAppointments(branchId, role, { member_id: memberId, view: 'upcoming', limit: 20 }).then((r) => {
      if (!live) return;
      setFailure(failureOf(r));
      if (r.ok) setRows(r.data.data);
    });
    return () => {
      live = false;
    };
  }, [branchId, memberId, role, member]);
  return { rows, failure };
}

/** The branch's providers, for the trainer and consultant pickers. Read once when the dialog opens. */
export function useProviders(branchId: string, role: ActingRole) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    void fetchProviders(branchId, role).then((r) => {
      if (!live) return;
      setFailure(failureOf(r));
      if (r.ok) setProviders(r.data);
    });
    return () => {
      live = false;
    };
  }, [branchId, role]);
  return { providers, failure };
}
