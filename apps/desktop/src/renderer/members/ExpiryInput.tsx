import { useLocale } from '../app/Providers';
import { TextField } from '../ui/TextField';

/** The package expiry: a date (Asia/Jerusalem, not before `min`) and a "no expiry" check, shared by the sale and the free-workout approval. */
export function ExpiryInput({
  value,
  noExpiry,
  min,
  error,
  onChange,
}: {
  value: string;
  noExpiry: boolean;
  min: string;
  error?: string | undefined;
  onChange: (v: { value: string; noExpiry: boolean }) => void;
}) {
  const { t } = useLocale();
  return (
    <>
      {noExpiry ? null : (
        <TextField
          label={t('packages.expiry')}
          type="date"
          value={value}
          min={min}
          onChange={(e) => onChange({ value: e.target.value, noExpiry })}
          {...(error ? { error } : {})}
        />
      )}
      <label className="check-row">
        <input type="checkbox" checked={noExpiry} onChange={(e) => onChange({ value, noExpiry: e.target.checked })} />
        <span>{t('packages.noExpiry')}</span>
      </label>
    </>
  );
}
