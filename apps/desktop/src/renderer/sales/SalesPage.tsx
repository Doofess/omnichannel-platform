import { useState } from 'react';
import type { SalesPowers } from '@omni/client-core/sales';
import { useLocale } from '../app/Providers';
import type { ActingRole } from './api';
import { MonthlyTotals } from './MonthlyTotals';
import { PriceListTab } from './PriceListTab';
import './sales.css';
import { TitleIcon } from '../ui/TitleIcon';

type Tab = 'totals' | 'prices';

/**
 * The Sales section (D328): Monthly totals and Price list as two tabs, each shown only to a role whose permissions allow it.
 * It opens on the first tab the role may see; a role with neither tab never reaches the page.
 */
export function SalesPage({ branchId, role, powers }: { branchId: string; role: ActingRole; powers: SalesPowers }) {
  const { t } = useLocale();
  const tabs: Tab[] = [...(powers.seesTotals ? (['totals'] as const) : []), ...(powers.seesPrices ? (['prices'] as const) : [])];
  const [picked, setPicked] = useState<Tab | null>(null);
  const tab: Tab | undefined = picked !== null && tabs.includes(picked) ? picked : tabs[0];
  const label: Record<Tab, string> = { totals: t('sales.tabTotals'), prices: t('sales.tabPrices') };

  return (
    <section className="sl" aria-labelledby="sl-title">
      <h1 id="sl-title" className="sl-title page-title">
        <TitleIcon name="receipt_long" />
        {t('sales.title')}
      </h1>
      <div className="sl-tabs" role="tablist" aria-label={t('sales.title')}>
        {tabs.map((k) => (
          <button key={k} type="button" role="tab" className="sl-tab" aria-selected={k === tab} onClick={() => setPicked(k)}>
            {label[k]}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'totals' ? <MonthlyTotals branchId={branchId} role={role} /> : null}
        {tab === 'prices' ? <PriceListTab branchId={branchId} role={role} powers={powers} /> : null}
      </div>
    </section>
  );
}
