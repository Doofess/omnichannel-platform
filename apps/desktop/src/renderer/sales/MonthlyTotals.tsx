import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import {
  dayRangeProblem,
  defaultDayRange,
  formatCoverage,
  formatMonth,
  formatNis,
  fromBounds,
  monthCoverage,
  newestFirst,
  sumMonths,
  toBounds,
} from '@omni/client-core/sales';
import { failureOf, useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { TextField } from '../ui/TextField';
import { monthlyTotals, type ActingRole, type BridgeResult } from './api';

/**
 * Monthly branch totals (D330, D518): from the 1st of the month 11 months ago to today to start with, newest month first, a
 * total row under them. From and To are dates; the first and last month count only the chosen days and say which. A range
 * that is backwards or touches more than 24 months explains itself and sends no request; a cleared date keeps the old one.
 */
export function MonthlyTotals({ branchId, role }: { branchId: string; role: ActingRole }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  // The opening range and "today" are fixed when the tab mounts: the Asia/Jerusalem date of the clock then.
  const [today] = useState(() => Temporal.Now.instant().toZonedDateTimeISO('Asia/Jerusalem').toPlainDate().toString());
  const [range, setRange] = useState(() => defaultDayRange(Temporal.Now.instant()));
  const problem = dayRangeProblem(range.from, range.to);
  const fromLimits = fromBounds(range.to);
  const toLimits = toBounds(range.from, today);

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
        <TextField
          label={t('sales.from')}
          type="date"
          value={range.from}
          min={fromLimits.min}
          max={fromLimits.max}
          onChange={(e) => {
            const from = e.target.value;
            if (from) setRange((r) => ({ ...r, from }));
          }}
        />
        <TextField
          label={t('sales.to')}
          type="date"
          value={range.to}
          min={toLimits.min}
          max={toLimits.max}
          onChange={(e) => {
            const to = e.target.value;
            if (to) setRange((r) => ({ ...r, to }));
          }}
        />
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
              {months.map((m) => {
                const cut = monthCoverage(m.month, range.from, range.to);
                return (
                  <tr key={m.month} data-month={m.month}>
                    <th scope="row">
                      {formatMonth(m.month, lang)}
                      {cut ? (
                        <span className="sl-coverage" dir="ltr">
                          {formatCoverage(cut.first, cut.last)}
                        </span>
                      ) : null}
                    </th>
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
                );
              })}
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
