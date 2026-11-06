import type { UpdateState } from '../../shared/bridge';
import { useT } from '../app/Providers';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { UpdateProgress } from './UpdateProgress';

/** Asks before anything downloads. While it downloads or installs, Cancel and Esc do nothing and Confirm is busy. */
export function UpdateDialog({
  open,
  state,
  onConfirm,
  onClose,
}: {
  open: boolean;
  state: UpdateState;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const busy = state.kind === 'downloading' || state.kind === 'installing';
  const version = 'version' in state ? state.version : '';
  return (
    <ConfirmDialog
      open={open}
      title={t('update.confirmTitle')}
      body={busy || state.kind === 'failed' ? <UpdateProgress state={state} /> : t('update.confirmBody', { version })}
      confirmLabel={t('update.confirm')}
      onConfirm={onConfirm}
      pending={busy}
      failure={null}
      onClose={onClose}
    />
  );
}
