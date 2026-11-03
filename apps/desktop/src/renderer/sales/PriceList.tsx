import { useQuery } from '@tanstack/react-query';
import { formatNis, sortPrices } from '@omni/client-core/sales';
import { failureOf, useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { priceList, type ActingRole, type BridgeResult } from './api';

/** The live price list, personal first then couples, by size and level. Task 4 adds the chain admin editing on top. */
export function PriceList({ branchId, role }: { branchId: string; role: ActingRole }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const q = useQuery({
    queryKey: ['price-list', branchId, role],
    retry: false,
    queryFn: async () => {
      const r = await priceList(branchId, role);
      if (!r.ok) throw r;
      return r.data.prices;
    },
  });
  const failure = q.isError ? (failureOf(q.error as unknown as BridgeResult<unknown>) ?? { kind: 'other' as const }) : null;
  const rows = sortPrices(q.data ?? []);
  const kindLabel = (k: string) => (k === 'couples' ? t('sales.kindCouples') : t('sales.kindPersonal'));

  return (
    <div className="sl-prices">
      {failure ? (
        <>
          <Banner tone="danger">{failureText(failure)}</Banner>
          <div>
            <Button variant="secondary" onClick={() => void q.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        </>
      ) : null}
      {!failure && q.data === undefined ? <Spinner /> : null}
      {q.data !== undefined && rows.length === 0 ? <p className="sl-empty">{t('prices.empty')}</p> : null}
      {rows.length > 0 ? (
        <ul className="sl-price-list">
          {rows.map((p) => (
            <li key={p.price_id} className="sl-price-row" data-price={p.price_id}>
              <span>{t('prices.item', { kind: kindLabel(p.kind), size: p.size, level: p.level })}</span>
              <span className="sl-num">{formatNis(p.price_minor, lang)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
