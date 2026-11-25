import { useState } from 'react';
import { useT } from '../app/Providers';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import '../appointments/appointments.css';

/**
 * The question on Save when a staff card's number changed (S07, D513, D203): the warning and the tick that the ID was checked in
 * person. Confirm stays off until the tick is on. The window is mounted only while the question is open, so it starts unticked.
 */
export function PhoneChangeDialog({ name, pending, onConfirm, onClose }: { name: string; pending: boolean; onConfirm: () => void; onClose: () => void }) {
  const t = useT();
  const [checked, setChecked] = useState(false);
  return (
    <ConfirmDialog
      open
      title={t('recovery.title', { name })}
      body={
        <>
          <p>{t('recovery.body')}</p>
          <label className="check-row">
            <input type="checkbox" data-testid="phone-change-id-checked" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>{t('recovery.idChecked')}</span>
          </label>
        </>
      }
      confirmLabel={t('phone.changeNumber')}
      confirmDisabled={!checked}
      onConfirm={onConfirm}
      pending={pending}
      failure={null}
      onClose={onClose}
    />
  );
}
