import { useState } from 'react';
import { formatNis, type SalesPowers } from '@omni/client-core/sales';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import type { ActingRole } from './api';
import { PurchaseHistoryDialog } from './PurchaseHistoryDialog';
import { usePurchases } from './usePurchases';

/**
 * The member page's purchase totals (D329): personal and couples rows with packages, workouts and, when the reply carries
 * it, NIS; the free-workout counts; and a button to the full history. It makes no call without `history.read_counts`. A
 * FORBIDDEN answer (a trainer opening a member who is not their trainee) renders nothing: no section, no button, no banner.
 * The amount column needs the role's `history.read_amounts` and a reply that has amounts: the server leaves every NIS key
 * out for a trainer, and the client never prints a 0 for it.
 */
export function PurchasesSummary({ branchId, role, memberId, powers }: { branchId: string; role: ActingRole; memberId: string; powers: SalesPowers }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [open, setOpen] = useState(false);
  const { data, failure, forbidden, refetch } = usePurchases(branchId, role, memberId, powers.seesHistory);
  if (!powers.seesHistory || forbidden) return null;

  if (failure) {
    return (
      <section className="mp-section" data-testid="purchases-failure">
        <Banner tone="danger">
          {failureText(failure)}{' '}
          <Button variant="quiet" onClick={() => void refetch()}>
            {t('common.retry')}
          </Button>
        </Banner>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="mp-section" aria-busy="true">
        <Spinner />
      </section>
    );
  }

  const { personal, couples, free_workouts: free } = data.totals;
  const amounts = powers.seesAmounts && (personal.total_minor !== undefined || couples.total_minor !== undefined);
  const kinds = [
    { key: 'personal', label: t('sales.kindPersonal'), totals: personal },
    { key: 'couples', label: t('sales.kindCouples'), totals: couples },
  ] as const;

  return (
    <section className="mp-section" data-testid="section-purchases">
      <h3 className="mp-title">{t('purchases.title')}</h3>
      <table className="pu-table">
        <thead>
          <tr>
            <td />
            <th scope="col" className="pu-num">
              {t('purchases.packages')}
            </th>
            <th scope="col" className="pu-num">
              {t('purchases.workouts')}
            </th>
            {amounts ? (
              <th scope="col" className="pu-num">
                {t('purchases.amount')}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {kinds.map(({ key, label, totals }) => (
            <tr key={key} data-row={key}>
              <th scope="row">{label}</th>
              <td className="pu-num">{totals.packages}</td>
              <td className="pu-num">{totals.workouts}</td>
              {amounts ? (
                <td className="pu-num" data-amount>
                  {totals.total_minor !== undefined ? formatNis(totals.total_minor, lang) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {free.personal + free.couples > 0 ? <p className="appt-note">{t('purchases.freeCounts', { personal: free.personal, couples: free.couples })}</p> : null}
      <Button onClick={() => setOpen(true)}>{t('purchases.open')}</Button>
      {open ? <PurchaseHistoryDialog rows={data.sales} showAmounts={powers.seesAmounts} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}
