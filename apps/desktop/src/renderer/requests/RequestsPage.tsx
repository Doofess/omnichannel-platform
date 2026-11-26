import { useMemo, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { openOldestFirst, type RequestPowers } from '@omni/client-core/requests';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { useFeedback } from '../ui/FeedbackDialog';
import { Spinner } from '../ui/Spinner';
import type { ActingRole } from './api';
import { DecideDialog, doneTitle } from './DecideDialog';
import { RequestCard, type DecideMode } from './RequestCard';
import { RequestRow } from './RequestRow';
import { RequestWindow } from './RequestWindow';
import { useOpenRequests, useRecentDecisions } from './useRequests';
import './requests.css';
import { TitleIcon } from '../ui/TitleIcon';

/**
 * The Requests section (D327): open requests oldest first with their age, each decided in a centred window; below them the
 * last decisions, read-only. The open list is the query the sidebar badge reads too.
 */
export function RequestsPage({
  branchId,
  role,
  powers,
  ownStaffId,
}: {
  branchId: string;
  role: ActingRole;
  powers: RequestPowers;
  ownStaffId: string | undefined;
}) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const { success } = useFeedback();
  const { open, failure, loaded, reload } = useOpenRequests(branchId, role, powers, ownStaffId);
  const { recent, reload: reloadRecent } = useRecentDecisions(branchId, role, true);
  const [acting, setActing] = useState<{ id: string; mode: DecideMode } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const now = useMemo(() => Temporal.Now.instant(), [open]);
  const sorted = useMemo(() => openOldestFirst(open), [open]);
  const reloadAll = async () => {
    await Promise.all([reload(), reloadRecent()]);
  };

  return (
    <section className="rq" aria-labelledby="rq-title">
      <h1 id="rq-title" className="rq-title page-title">
        <TitleIcon name="seal-check" />
        {t('requests.title')}
      </h1>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {!loaded && !failure ? <Spinner /> : null}
      <div className="rq-list" data-section="open">
        {loaded && !failure && sorted.length === 0 ? <p className="rq-empty">{t('requests.empty')}</p> : null}
        {sorted.map((r) => (
          <RequestCard key={r.id} request={r} role={role} powers={powers} ownStaffId={ownStaffId} now={now} onAct={(mode) => setActing({ id: r.id, mode })} />
        ))}
      </div>
      {recent.length > 0 ? (
        <>
          <h2 className="rq-subtitle">{t('requests.recent')}</h2>
          <div className="rq-list" data-section="recent">
            {recent.map((r) => (
              <RequestRow key={r.id} request={r} onOpen={() => setOpenId(r.id)} />
            ))}
          </div>
        </>
      ) : null}
      {openId ? (
        <RequestWindow
          branchId={branchId}
          role={role}
          id={openId}
          powers={powers}
          ownStaffId={ownStaffId}
          onClose={() => {
            setOpenId(null);
            void reloadAll();
          }}
        />
      ) : null}
      {acting ? (
        <DecideDialog
          branchId={branchId}
          role={role}
          request={open.find((r) => r.id === acting.id) ?? null}
          mode={acting.mode}
          onStale={reloadAll}
          onClose={() => setActing(null)}
          onDone={() => {
            const mode = acting.mode;
            setActing(null);
            success(t(doneTitle(mode)));
            void reloadAll();
          }}
        />
      ) : null}
    </section>
  );
}
