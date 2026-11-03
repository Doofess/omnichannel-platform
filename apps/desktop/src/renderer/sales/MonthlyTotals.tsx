import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { defaultRange, formatMonth, formatNis, newestFirst, rangeProblem, sumMonths } from '@omni/client-core/sales';
import { failureOf, useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { monthlyTotals, type ActingRole, type BridgeResult } from './api';
import { MonthStepper } from './MonthStepper';

/**
 * Monthly branch totals (D330): the last 12 months to start with, newest first, a total row under them. From and To step
 * month by month; a range that is backwards or longer than 24 months explains itself and sends no request.
 */
export function MonthlyTotals({ branchId, role }: { branchId: string; role: ActingRole }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  // The opening range is fixed when the tab mounts: the Asia/Jerusalem month of the clock then.
  const [range, setRange] = useState(() => defaultRange(Temporal.Now.instant()));
  const problem = rangeProblem(range.from, range.to);

  const q = useQuery({
    queryKey: ['sales-monthly', branchId, role, range.from, range.to],
    enabled: problem === null,
    retry: false,
    queryFn: async () => {
      const r = await monthlyTotals(branchId, { from: range.from, to: range.to }, role);
      if (!r.ok) throw r;
      return r.data.months;
    },
  });

  const months = useMemo(() => newestFirst(q.data ?? []), [q.data]);
  const total = useMemo(() => sumMonths(months), [months]);
  const failure = q.isError ? (failureOf(q.error as unknown as BridgeResult<unknown>) ?? { kind: 'other' as const }) : null;
  const nis = (minor: number) => formatNis(minor, lang);

  return (
    <div className="sl-totals">
      <div className="sl-range">
        <MonthStepper label={t('sales.from')} value={range.from} onChange={(from) => setRange((r) => ({ ...r, from }))} />
        <MonthStepper label={t('sales.to')} value={range.to} onChange={(to) => setRange((r) => ({ ...r, to }))} />
      </div>
      {problem === 'order' ? <Banner tone="danger">{t('sales.rangeOrder')}</Banner> : null}
      {problem === 'tooLong' ? <Banner tone="danger">{t('sales.rangeTooLong')}</Banner> : null}
      {problem === null && failure ? (
        <>
          <Banner tone="danger">{failureText(failure)}</Banner>
          <div>
            <Button variant="secondary" onClick={() => void q.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        </>
      ) : null}
      {problem === null && !failure && q.data === undefined ? <Spinner /> : null}
      {problem === null && q.data !== undefined ? (
        <div className="sl-scroll">
          <table className="sl-table">
            <thead>
              <tr>
                <th scope="col">{t('sales.month')}</th>
                <th scope="col" className="sl-num">
                  {t('sales.personalPackages')}
                </th>
                <th scope="col" className="sl-num">
                  {t('sales.personalAmount')}
                </th>
                <th scope="col" className="sl-num">
                  {t('sales.couplesPackages')}
                </th>
                <th scope="col" className="sl-num">
                  {t('sales.couplesAmount')}
                </th>
                <th scope="col" className="sl-num">
                  {t('sales.freeWorkouts')}
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} data-month={m.month}>
                  <th scope="row">{formatMonth(m.month, lang)}</th>
                  <td className="sl-num" data-col="personal-packages">
                    {m.personal.packages}
                  </td>
                  <td className="sl-num" data-col="personal-amount">
                    {nis(m.personal.total_minor)}
                  </td>
                  <td className="sl-num" data-col="couples-packages">
                    {m.couples.packages}
                  </td>
                  <td className="sl-num" data-col="couples-amount">
                    {nis(m.couples.total_minor)}
                  </td>
                  <td className="sl-num" data-col="free">
                    {m.free_workouts.personal + m.free_workouts.couples}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t('sales.total')}</th>
                <td className="sl-num" data-col="personal-packages">
                  {total.personal.packages}
                </td>
                <td className="sl-num" data-col="personal-amount">
                  {nis(total.personal.total_minor)}
                </td>
                <td className="sl-num" data-col="couples-packages">
                  {total.couples.packages}
                </td>
                <td className="sl-num" data-col="couples-amount">
                  {nis(total.couples.total_minor)}
                </td>
                <td className="sl-num" data-col="free">
                  {total.free}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}
    </div>
  );
}
