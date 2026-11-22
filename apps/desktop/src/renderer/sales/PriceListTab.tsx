import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PriceEntry } from '@omni/api-contract';
import { formatNis, sortPrices, type SalesPowers } from '@omni/client-core/sales';
import { failureOf, useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import { useFeedback } from '../ui/FeedbackDialog';
import { Spinner } from '../ui/Spinner';
import { priceList, type ActingRole, type BridgeResult } from './api';
import { PriceWindow, type PriceMode } from './PriceWindow';

/**
 * The live price list, personal first then couples, by size and level. A role with `price_list.edit` (read from its
 * permissions, never its name) also gets Add, and Change and Remove on each row; each opens a centred window (D331).
 */
export function PriceListTab({ branchId, role, powers }: { branchId: string; role: ActingRole; powers: SalesPowers }) {
  const { t, lang } = useLocale();
  const { success } = useFeedback();
  const [acting, setActing] = useState<{ mode: PriceMode; entry?: PriceEntry } | null>(null);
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
  const reload = async (): Promise<PriceEntry[]> => (await q.refetch()).data ?? q.data ?? [];
  const kindLabel = (k: string) => (k === 'couples' ? t('sales.kindCouples') : t('sales.kindPersonal'));

  return (
    <div className="sl-prices">
      {powers.editsPrices && q.data !== undefined ? (
        <div className="sl-actions">
          <Button variant="primary" icon="add" data-testid="price-add" onClick={() => setActing({ mode: 'add' })}>
            {t('prices.add')}
          </Button>
        </div>
      ) : null}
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
              {powers.editsPrices ? <EditButton label={t('prices.change')} data-testid="price-change" onClick={() => setActing({ mode: 'change', entry: p })} /> : null}
              {powers.editsPrices ? (
                <span className="sl-row-actions">
                  <Button variant="quiet" data-testid="price-retire" onClick={() => setActing({ mode: 'retire', entry: p })}>
                    {t('prices.retire')}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {acting ? (
        <PriceWindow
          branchId={branchId}
          role={role}
          mode={acting.mode}
          {...(acting.entry ? { entry: acting.entry } : {})}
          prices={q.data ?? []}
          onStale={reload}
          onClose={() => setActing(null)}
          onDone={(text) => {
            setActing(null);
            success(text);
            void q.refetch();
          }}
        />
      ) : null}
    </div>
  );
}
