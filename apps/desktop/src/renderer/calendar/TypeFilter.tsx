import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { AppointmentType } from '@omni/api-contract';
import { resolveColour } from '@omni/booking-domain';
import { useLocale } from '../app/Providers';
import { fetchAppointmentTypes, fetchMyColours } from '../appointments/api';
import type { ActingRole } from './api';

/** One chip: an appointment type, or the Tours chip (`__tours`), which only needs an id and its names. */
export type TypeChip = { type: Pick<AppointmentType, 'id' | 'name_he' | 'name_en'>; colourKey: string };

/**
 * The kinds of appointment a role can see on the company calendar: the row security of the calendar read
 * (appointments_select, last set in supabase/migrations/20261025000100_couples.sql). A manager reads every row, a
 * trainer their own sessions and their trainees' rows of any kind, a consultant their own meetings and every row they
 * created (sessions booked for trainees, D100), a receptionist consultant meetings only (derived: `meetingsOnly`, plan 36 ruling 5).
 */
const seenKinds = (meetingsOnly: boolean): readonly string[] | null => (meetingsOnly ? ['consultant_meeting'] : null);

/**
 * The branch's enabled appointment types the acting role can see, each with the viewer's colour (the personal colour
 * when set, else the kind default: the same resolution the blocks use). Empty until read, and when a read fails.
 */
export function useTypeChips(branchId: string, role: ActingRole | null, meetingsOnly: boolean): TypeChip[] {
  const [types, setTypes] = useState<AppointmentType[]>([]);
  const [colours, setColours] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (role === null) return;
    let live = true;
    void fetchAppointmentTypes(branchId, role).then((r) => live && r.ok && setTypes(r.data));
    void fetchMyColours().then((r) => {
      if (live && r.ok) setColours(new Map((r.data.types ?? []).map((x) => [x.appointment_type_id, x.colour.key])));
    });
    return () => {
      live = false;
    };
  }, [branchId, role]);
  return useMemo(() => {
    const kinds = role === null ? [] : seenKinds(meetingsOnly);
    return types
      .filter((x) => x.enabled && (kinds === null || kinds.includes(x.kind)))
      .map((type) => ({ type, colourKey: colours.get(type.id) ?? resolveColour({ appointmentKey: null, typeKey: null, kind: type.kind }).key }));
  }, [types, colours, role, meetingsOnly]);
}

/**
 * One toggle chip per appointment type the role can see (D260): a swatch in the viewer's colour for the type, then the
 * name as plain text (yellow is never text on white, D143). A pressed chip shows its type; the last one stays on.
 */
export function TypeFilter({
  types,
  hidden,
  onChange,
}: {
  types: readonly TypeChip[];
  hidden: ReadonlySet<string>;
  onChange: (typeId: string) => void;
}) {
  const { t, lang } = useLocale();
  return (
    <div className="cal-types" role="group" aria-label={t('calendar.typeFilter')} data-testid="type-filter">
      {types.map(({ type, colourKey }) => {
        const shown = !hidden.has(type.id);
        return (
          <button
            key={type.id}
            type="button"
            className="cal-type"
            data-type-chip={type.id}
            aria-pressed={shown}
            aria-disabled={shown && types.length - hidden.size <= 1 ? true : undefined}
            onClick={() => onChange(type.id)}
          >
            <span className="cal-type-swatch" style={{ '--swatch': `var(--palette-${colourKey})` } as CSSProperties} aria-hidden="true" />
            <span className="cal-type-name">{lang === 'en' ? (type.name_en ?? type.name_he) : type.name_he}</span>
          </button>
        );
      })}
    </div>
  );
}
