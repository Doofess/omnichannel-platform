import { useEffect, useState } from 'react';
import { useT } from '../app/Providers';
import type { ActingRole } from './api';
import { MemberList } from './MemberList';
import { MemberPane } from './MemberPane';
import './members.css';

/**
 * Members (D261): the list on one side, the member page beside it. `selectedId` is the member opened from elsewhere
 * through `useOpenMember`; picking in the list or the partner link changes the page.
 */
export function MembersPage({
  branchId,
  role,
  ownStaffId,
  selectedId,
}: {
  branchId: string;
  role: ActingRole | null;
  ownStaffId?: string | null | undefined;
  selectedId?: string | null | undefined;
}) {
  const t = useT();
  const [picked, setPicked] = useState<string | null>(selectedId ?? null);
  useEffect(() => {
    if (selectedId) setPicked(selectedId);
  }, [selectedId]);

  return (
    <section className="members" aria-labelledby="members-title">
      <h1 id="members-title" className="members-title">
        {t('members.title')}
      </h1>
      {role ? (
        <div className="members-body">
          <MemberList branchId={branchId} role={role} ownStaffId={ownStaffId} selectedId={picked} onPick={(m) => setPicked(m.id)} />
          {picked ? (
            <MemberPane key={picked} branchId={branchId} role={role} ownStaffId={ownStaffId} memberId={picked} onOpenMember={setPicked} />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
