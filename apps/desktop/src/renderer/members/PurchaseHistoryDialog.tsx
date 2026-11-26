import type { PurchaseRow } from '@omni/api-contract';
import { formatNis } from '@omni/client-core/sales';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import { Dialog } from '../ui/Dialog';
import { parseDay } from './standingText';

/**
 * The member's full purchase history in a centred window (D329, D278), newest first as the server sends it. A price shows
 * only when the row carries `price_minor` and the role may read amounts.
 */
export function PurchaseHistoryDialog({ rows, showAmounts, onClose }: { rows: PurchaseRow[]; showAmounts: boolean; onClose: () => void }) {
  const { t, lang } = useLocale();
  const dates = useDateText();
  const kindLabel = (k: string) => (k === 'couples' ? t('sales.kindCouples') : t('sales.kindPersonal'));
  const item = (r: PurchaseRow): string => {
    if (r.source === 'free_workout') return t('purchases.freeItem', { kind: kindLabel(r.kind) });
    // An import has no level: the pack size is all the old system recorded.
    if (r.level === null) return `${kindLabel(r.kind)} · ${r.size} ${t('purchases.workouts')}`;
    return t('prices.item', { kind: kindLabel(r.kind), size: r.size, level: r.level });
  };
  const who = (r: PurchaseRow): string =>
    r.source === 'free_workout'
      ? t('purchases.givenBy', { name: r.sold_by?.display_name ?? '' })
      : r.sold_by
        ? t('purchases.soldBy', { name: r.sold_by.display_name })
        : t('purchases.imported');

  return (
    <Dialog open title={t('purchases.historyTitle')} onClose={onClose} size="wide">
      {rows.length === 0 ? (
        <p className="appt-note">{t('purchases.empty')}</p>
      ) : (
        <ul className="pu-list">
          {rows.map((r) => (
            <li key={r.sale_id} className="pu-row" data-sale={r.sale_id}>
              <span className="pu-date">{dates.long(parseDay(r.sold_on))}</span>
              <span className="pu-item">{item(r)}</span>
              {showAmounts && r.price_minor !== undefined ? (
                <span className="pu-num" data-amount>
                  {formatNis(r.price_minor, lang)}
                </span>
              ) : null}
              <span className="pu-who">{who(r)}</span>
              {r.reason ? <span className="pu-note">{t('purchases.reason', { reason: r.reason })}</span> : null}
              {r.partner ? <span className="pu-note">{t('purchases.with', { name: r.partner.display_name })}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
