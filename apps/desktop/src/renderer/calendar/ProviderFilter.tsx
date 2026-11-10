import type { Provider } from '@omni/api-contract';
import { useT } from '../app/Providers';

/** A receptionist who gives tours but is not a provider of appointments: listed so the calendar can show only their tours. */
export type Giver = { staff_id: string; display_name: string };

/** All providers, or one. Only receptionists and managers get this; a trainer or consultant sees their own column. */
export function ProviderFilter({
  providers,
  value,
  onChange,
  givers = [],
}: {
  providers: readonly Provider[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** The branch's tour givers (the receptionists); those who are not providers are added after the providers. */
  givers?: readonly Giver[];
}) {
  const t = useT();
  const extra = givers.filter((g) => !providers.some((p) => p.id === g.staff_id));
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
        {extra.map((g) => (
          <option key={g.staff_id} value={g.staff_id}>
            {g.display_name}
          </option>
        ))}
      </select>
    </label>
  );
}
