import type { BridgeProblem, BridgeResult } from '../../shared/bridge';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import './staff.css';

export type MoveClient = NonNullable<BridgeProblem['client']>;

/** The client a write answered CLIENT_MOVE_CONFIRMATION_REQUIRED about (D500); null for any other answer. */
export function clientToMove(r: BridgeResult<unknown> | undefined): MoveClient | null {
  if (!r || r.ok || !('problem' in r)) return null;
  return r.problem.code === 'CLIENT_MOVE_CONFIRMATION_REQUIRED' && r.problem.client ? r.problem.client : null;
}

/**
 * The confirmation before a staff write moves a live client's number to the staff pool (D500): a new staff card, a first role in
 * the branch or access turned back on. It names the client and says what is hidden, frozen and paused; the write is sent again
 * with `move_client` only from here.
 */
export function ClientMoveDialog({
  client,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  client: MoveClient;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog
      open
      title={t('staff.clientMove.title', { name: client.name })}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={pending} data-testid="client-move-confirm" onClick={onConfirm}>
            {t('staff.clientMove.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="st-summary">
          <p data-testid="client-move-body">
            {client.workouts_left === 1 ? t('staff.clientMove.bodyOne') : t('staff.clientMove.body', { count: client.workouts_left })}
          </p>
        </div>
      </div>
    </Dialog>
  );
}
