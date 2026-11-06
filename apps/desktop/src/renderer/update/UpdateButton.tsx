import { useState } from 'react';
import { useT } from '../app/Providers';
import { UpdateDialog } from './UpdateDialog';
import type { UpdateHandle } from './useUpdate';
import './update.css';

/** The round download arrow in the title bar. Hidden unless an update is waiting or on its way. */
export function UpdateButton({ update }: { update: UpdateHandle }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const state = update.status?.state;
  if (!state || state.kind === 'off' || state.kind === 'none' || state.kind === 'checking') return null;
  return (
    <>
      <div className="update-corner">
        <button type="button" className="update-icon" aria-label={t('update.available')} title={t('update.available')} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
            <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      <UpdateDialog open={open} state={state} onConfirm={() => void update.install()} onClose={() => setOpen(false)} />
    </>
  );
}
