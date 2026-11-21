import type { StaffPowers } from '@omni/client-core/staff';
import { useEffect, useState } from 'react';
import type { Appointment, Member } from '@omni/api-contract';
import type { RequestPowers } from '@omni/client-core/requests';
import type { SalesPowers } from '@omni/client-core/sales';
import { useT } from '../app/Providers';
import type { StaffRole } from '../app/actingRole';
import { Button } from '../ui/Button';
import { MemberList } from './MemberList';
import { MemberPane } from './MemberPane';
import { RegisterMemberDialog } from './RegisterMemberDialog';
import './members.css';
import { TitleIcon } from '../ui/TitleIcon';

/**
 * Members (D261): the list on one side, the member page beside it. `selectedId` is the member opened from elsewhere
 * through `useOpenMember`; picking in the list or the partner link changes the page.
 */
export function MembersPage({
  branchId,
  role,
  staff,
  ownStaffId,
  accountId,
  selectedId,
  noChargeCancel,
  mayCouples,
  maySell,
  powers,
  sales,
  onOpenAppointment,
}: {
  branchId: string;
  role: StaffRole | null;
  /** The acting role's staff powers (D335), for the booking dialog. */
  staff: StaffPowers;
  ownStaffId?: string | null | undefined;
  /** Keys the kept member list (with the branch and role). */
  accountId?: string | null | undefined;
  selectedId?: string | null | undefined;
  /** The acting role may cancel a workout without charge (`credits.cancel_no_charge`); without it, cancelling a series' booked sessions needs a reason (D311). */
  noChargeCancel?: boolean | undefined;
  /** The acting role has `members.couples` / `packages.sell` (from /me role_permissions, D323). */
  mayCouples?: boolean | undefined;
  maySell?: boolean | undefined;
  /** The acting role's request powers (free workout give or ask). */
  powers?: RequestPowers | undefined;
  /** The acting role's sales powers (purchase totals and history on the member page). */
  sales?: SalesPowers | undefined;
  onOpenAppointment?: ((appt: Appointment) => void) | undefined;
}) {
  const t = useT();
  const [picked, setPicked] = useState<string | null>(selectedId ?? null);
  // The member as the page last read it; the list patches that row so a write is not stale beside the page.
  const [fresh, setFresh] = useState<Member | null>(null);
  const [registering, setRegistering] = useState(false);
  // Bumped after a registration and after a membership write, so the list reads again (ruling 11).
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((k) => k + 1);
  useEffect(() => {
    if (selectedId) setPicked(selectedId);
  }, [selectedId]);

  return (
    <section className="members" aria-labelledby="members-title">
      <div className="members-head">
        <h1 id="members-title" className="members-title page-title">
          <TitleIcon name="users" />
          {t('members.title')}
        </h1>
        {role && staff.registersMembers ? (
          <Button variant="primary" icon="add" data-testid="members-register" onClick={() => setRegistering(true)}>
            {t('memberAdmin.register')}
          </Button>
        ) : null}
      </div>
      {role ? (
        <div className="members-body">
          <MemberList
            accountId={accountId}
            branchId={branchId}
            role={role}
            ownStaffId={ownStaffId}
            selectedId={picked}
            fresh={fresh}
            inactiveFilter={staff.setsActivity}
            refreshKey={refreshKey}
            onPick={(m) => setPicked(m.id)}
          />
          {picked ? (
            <MemberPane
              key={picked}
              branchId={branchId}
              role={role}
              staff={staff}
              ownStaffId={ownStaffId}
              memberId={picked}
              noChargeCancel={noChargeCancel}
              mayCouples={mayCouples}
              maySell={maySell}
              powers={powers}
              sales={sales}
              onOpenMember={setPicked}
              onOpenAppointment={onOpenAppointment}
              onMember={setFresh}
              onWrite={refresh}
            />
          ) : null}
        </div>
      ) : null}
      {role && registering ? (
        <RegisterMemberDialog
          open
          branchId={branchId}
          role={role}
          mayActivate={staff.setsActivity}
          onRegistered={(m) => {
            setRegistering(false);
            setPicked(m.id);
            refresh();
          }}
          onClose={() => {
            setRegistering(false);
            refresh();
          }}
        />
      ) : null}
    </section>
  );
}
