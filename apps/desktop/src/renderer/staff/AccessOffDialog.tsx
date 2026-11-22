import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import './staff.css';

/**
 * The confirmation before a staff member's access to the branch is turned off (D499). It names the person, says what
 * turning it off does and, when the count loaded, how many future appointments stay booked. A count that did not load
 * (`count` null) leaves that line out; the switch still works.
 */
export function AccessOffDialog({
  name,
  count,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  name: string;
  count: number | null;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog
      open
      title={t('staff.access.confirmTitle', { name })}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={pending} onClick={onConfirm}>
            {t('staff.access.turnOff')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="st-summary">
          <p>{t('staff.access.confirmBody')}</p>
          {count !== null ? <p data-testid="staff-access-future">{t('staff.access.confirmFuture', { count })}</p> : null}
        </div>
      </div>
    </Dialog>
  );
}
