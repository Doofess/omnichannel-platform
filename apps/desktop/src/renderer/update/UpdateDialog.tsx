import type { UpdateState } from '../../shared/bridge';
import { useT } from '../app/Providers';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { UpdateProgress } from './UpdateProgress';

/**
 * Asks before anything downloads. While it downloads or installs Confirm is busy. A download can be hidden (Cancel, Esc,
 * Close) and goes on; only the installing step, when the app is about to quit, cannot be closed.
 */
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
      closeDisabled={state.kind === 'installing'}
      failure={null}
      onClose={onClose}
    />
  );
}
