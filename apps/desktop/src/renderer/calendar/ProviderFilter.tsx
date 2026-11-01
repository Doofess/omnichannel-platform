import type { Provider } from '@omni/api-contract';
import { useT } from '../app/Providers';

/** All providers, or one. Only receptionists and managers get this; a trainer or consultant sees their own column. */
export function ProviderFilter({
  providers,
  value,
  onChange,
}: {
  providers: readonly Provider[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useT();
  return (
    <label className="cal-filter">
      <span>{t('calendar.provider')}</span>
      <select
        className="cal-select"
        data-testid="provider-filter"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
      >
        <option value="">{t('calendar.allProviders')}</option>
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.display_name}
          </option>
        ))}
      </select>
    </label>
  );
}
