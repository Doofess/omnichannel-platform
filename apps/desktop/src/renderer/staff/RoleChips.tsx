import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';
import '../appointments/appointments.css';
import './staff.css';

/**
 * Role chips in STAFF_ORDER. `locked` chips are held roles the actor may not grant or remove (D297): shown, never switchable.
 * `shown` is already ordered by the caller.
 */
export function RoleChips({
  label,
  shown,
  selected,
  locked = [],
  onToggle,
}: {
  label: string;
  shown: readonly string[];
  selected: readonly string[];
  locked?: readonly string[];
  onToggle: (role: string) => void;
}) {
  const { t, tAbout } = useLocale();
  return (
    <div className="st-choice" role="group" aria-label={label}>
      <p className="appt-lead">{label}</p>
      <div className="chip-row">
        {shown.map((r) => {
          const isLocked = locked.includes(r);
          return (
            <button
              key={r}
              type="button"
              className="chip"
              data-role={r}
              aria-pressed={selected.includes(r)}
              disabled={isLocked}
              {...(isLocked ? { title: t('staff.roleLocked') } : {})}
              onClick={() => onToggle(r)}
            >
              {tAbout(null, `account.role.${r}` as StringKey)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
