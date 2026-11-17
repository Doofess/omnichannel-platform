import { useState } from 'react';
import { useT } from '../app/Providers';
import { Icon } from '../ui/Icon';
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
          <Icon name="download-simple" size={18} tone={false} />
        </button>
      </div>
      <UpdateDialog open={open} state={state} onConfirm={() => void update.install()} onClose={() => setOpen(false)} />
    </>
  );
}
