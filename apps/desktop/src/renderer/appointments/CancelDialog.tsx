import { useEffect, useRef, useState } from 'react';
import type { Appointment, CancelBody } from '@omni/api-contract';
import { mayAskNoCharge, type RequestPowers } from '@omni/client-core/requests';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { FreshNotice, mayDo } from './FreshNotice';
import { cancel } from './api';
import { useFreshAppointment } from './useFreshAppointment';
import './appointments.css';

export type CancelDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  appt: Appointment;
  /** The acting role holds `credits.cancel_no_charge` (from `/me` role_permissions); only then may it choose to return a workout. */
  noChargeCancel?: boolean | undefined;
  /** The acting role's request powers; with them the dialog offers to ask for the workout back where `mayAskNoCharge` allows. */
  requestPowers?: RequestPowers | undefined;
  /** `requested`: the cancel also asked a decider to return the workout. */
  onDone: (appt: Appointment, requested: boolean) => void;
  /** Someone else changed the appointment first (VERSION_CONFLICT): reload what the owner shows. */
  onConflict?: (() => void) | undefined;
  onClose: () => void;
};

/**
 * Cancel with a required reason (phone CancelSheet). A workout, or a funded counselling meeting, can return its session
 * to the package, on by default (D105/D131); a legacy consultant meeting took nothing and sends no `return_credit`. A
 * VERSION_CONFLICT re-reads the appointment, so the next press sends the new version; the typed reason stays.
 */
export function CancelDialog({ open, ...rest }: CancelDialogProps) {
  return open ? <CancelForm {...rest} /> : null;
}

function CancelForm({ branchId, role, appt, noChargeCancel = false, requestPowers, onDone, onConflict, onClose }: Omit<CancelDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const { fresh, failure: readFailure, reread } = useFreshAppointment(branchId, appt.id, role);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [returnCredit, setReturnCredit] = useState(true);
  const [ask, setAsk] = useState(false);
  const trimmed = reason.trim();
  const ready = mayDo(fresh, 'cancel');
  // A workout, or a funded counselling meeting: a legacy meeting took nothing, so it has nothing to return.
  const workout = (fresh ?? appt).provider.kind === 'trainer';
  const counselling = (fresh ?? appt).provider.kind === 'consultant' && !(fresh ?? appt).unfunded_legacy;
  // A trainer or couples session returns its workout only by a role with the no-charge permission (plan 32); the API
  // refuses `return_credit: true` from anyone else, so the others send false. Counselling keeps its choice (D312).
  const returnable = counselling || workout;
  const mayChoose = counselling || (workout && noChargeCancel);
  // D311/D312: a trainer or couples session funded by a package, for a role that asks rather than returns.
  const mayAsk = requestPowers !== undefined && mayAskNoCharge(fresh ?? appt, requestPowers);

  const { submit, pending, failure } = useSubmit<CancelBody, Appointment>(async (body, m) => {
    const r = await cancel(branchId, appt.id, body, role, m);
    if (alive.current && !r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      await reread();
      if (alive.current) onConflict?.();
    }
    return r;
  });

  const confirm = async () => {
    if (!ready || !alive.current) return;
    if (!trimmed) {
      setAttempted(true);
      reasonRef.current?.focus();
      return;
    }
    const body: CancelBody = {
      expected_version: fresh.version,
      confirmed: true,
      reason: trimmed,
      ...(returnable ? { return_credit: mayChoose ? returnCredit : false } : {}),
      ...(mayAsk && ask ? { no_charge_request: { reason: trimmed } } : {}),
    };
    const r = await submit(body);
    if (r?.ok && alive.current) onDone(r.data, mayAsk && ask);
  };

  return (
    <Dialog
      open
      title={t('appointments.cancelAction')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <Button variant="danger" busy={pending} disabled={!ready} onClick={() => void confirm()}>
          {t('appointments.cancelConfirm')}
        </Button>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {!ready || readFailure ? <FreshNotice fresh={fresh} failure={readFailure} action="cancel" /> : null}
        {ready ? (
          <>
            <TextArea
              ref={reasonRef}
              label={t('appointments.reason')}
              value={reason}
              required
              onChange={setReason}
              {...(attempted && !trimmed ? { error: t('common.reasonRequired') } : {})}
            />
            {mayChoose ? (
              <label className="check-row">
                <input type="checkbox" checked={returnCredit} onChange={(e) => setReturnCredit(e.target.checked)} />
                <span>{t(counselling ? 'appointments.returnCounselling' : 'appointments.returnCredit')}</span>
              </label>
            ) : null}
            {mayAsk ? (
              <>
                <label className="check-row">
                  <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
                  <span>{t('appointments.askNoCharge')}</span>
                </label>
                <p className="appt-note">{t('appointments.askNoChargeHelp')}</p>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
