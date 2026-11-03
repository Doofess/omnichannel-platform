import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { CreditRequest } from '@omni/api-contract';
import type { RequestPowers } from '@omni/client-core/requests';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { useFeedback } from '../ui/FeedbackDialog';
import { Spinner } from '../ui/Spinner';
import { creditRequest, type ActingRole } from './api';
import { DecideDialog, doneTitle } from './DecideDialog';
import { RequestCard, type DecideMode } from './RequestCard';
import './requests.css';

/**
 * One request opened from its inbox notice (D327): read by id, so it shows whatever state it is in. An open row acts as in the
 * list; a decided one is read-only. A request that is not in this branch, or hidden from the acting role, is `NOT_FOUND`.
 */
export function RequestWindow({
  branchId,
  role,
  id,
  powers,
  ownStaffId,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  id: string;
  powers: RequestPowers;
  ownStaffId: string | undefined;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const { success } = useFeedback();
  const queryClient = useQueryClient();
  const [row, setRow] = useState<CreditRequest | null>(null);
  const [gone, setGone] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [mode, setMode] = useState<DecideMode | null>(null);
  const [now] = useState(() => Temporal.Now.instant());

  const load = useCallback(async () => {
    const r = await creditRequest(branchId, id, role);
    if (r.ok) {
      setRow(r.data);
      setGone(false);
      setFailure(null);
    } else {
      const f = failureOf(r);
      if (f?.kind === 'problem' && f.code === 'NOT_FOUND') setGone(true);
      else setFailure(f);
    }
  }, [branchId, id, role]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <Dialog
        open
        title={t('requests.title')}
        onClose={onClose}
        actions={
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="rq-form">
          {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
          {gone ? <p className="rq-empty">{t('requests.gone')}</p> : null}
          {!row && !gone && !failure ? <Spinner /> : null}
          {row ? <RequestCard request={row} role={role} powers={powers} ownStaffId={ownStaffId} now={now} onAct={setMode} /> : null}
        </div>
      </Dialog>
      {mode ? (
        <DecideDialog
          branchId={branchId}
          role={role}
          request={row}
          mode={mode}
          onStale={load}
          onClose={() => setMode(null)}
          onDone={(r) => {
            const done = mode;
            setMode(null);
            setRow(r);
            success(t(doneTitle(done)));
            void load();
            // The sidebar badge reads the shared open list, so a decision made here reloads it too.
            void queryClient.invalidateQueries({ queryKey: ['credit-requests', branchId] });
          }}
        />
      ) : null}
    </>
  );
}
