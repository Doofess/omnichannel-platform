import { addMonths, formatMonth } from '@omni/client-core/sales';
import { useLocale } from '../app/Providers';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';

/** One month picker: back and forward buttons around the month name. `value` and `onChange` carry `YYYY-MM`. */
export function MonthStepper({ label, value, onChange }: { label: string; value: string; onChange: (ym: string) => void }) {
  const { t, lang } = useLocale();
  return (
    <div className="sl-stepper" role="group" aria-label={label}>
      <span className="sl-stepper-label" aria-hidden="true">
        {label}
      </span>
      <Button variant="quiet" aria-label={t('packages.monthBack')} onClick={() => onChange(addMonths(value, -1))}>
        <Icon name="caret-left" size={16} />
      </Button>
      <span className="sl-stepper-value" aria-live="polite">
        {formatMonth(value, lang)}
      </span>
      <Button variant="quiet" aria-label={t('packages.monthFwd')} onClick={() => onChange(addMonths(value, 1))}>
        <Icon name="caret-right" size={16} />
      </Button>
    </div>
  );
}
