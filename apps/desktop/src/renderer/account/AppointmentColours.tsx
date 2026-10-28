import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { MyColoursResponse } from '@omni/api-contract';
import { resolveColour, type ColourKey } from '@omni/booking-domain';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { ColourDialog } from '../appointments/ColourDialog';
import { fetchMyColours, setTypeColour } from '../appointments/api';
import { Banner } from '../ui/Banner';
import './account.css';

type TypeColour = MyColoursResponse['types'][number];

/** Account, appointment colours (D246): the viewer's own colour per appointment type. Nobody else sees them (D210). */
export function AppointmentColours() {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [types, setTypes] = useState<TypeColour[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const r = await fetchMyColours();
    if (!alive.current) return;
    if (r.ok) setTypes(r.data.types ?? []);
    else setFailure(failureOf(r));
  }, []);
  useEffect(() => void load(), [load]);

  const chosen = types.find((x) => x.appointment_type_id === open) ?? null;
  const pick = async (key: ColourKey | null) => {
    if (!chosen) return;
    setFailure(null);
    setOpen(null);
    const r = await setTypeColour(chosen.appointment_type_id, key);
    if (!alive.current) return;
    if (!r.ok) setFailure(failureOf(r));
    await load();
  };

  return (
    <div className="account-group account-colours" role="group" aria-labelledby="account-colours">
      <span id="account-colours" className="account-label">
        {t('colours.title')}
      </span>
      <span className="account-hint">{t('colours.hint')}</span>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <ul className="colour-list">
        {types.map((x) => (
          <li key={x.appointment_type_id}>
            <button type="button" className="colour-type" data-type-colour={x.appointment_type_id} onClick={() => setOpen(x.appointment_type_id)}>
              <span className="colour-dot" style={{ '--swatch': `var(--palette-${x.colour.key})` } as CSSProperties} aria-hidden="true" />
              <span className="colour-type-name">{lang === 'en' ? (x.name_en ?? x.name_he) : x.name_he}</span>
              <span className="colour-type-value">{t(`colour.name.${x.colour.key}`)}</span>
            </button>
          </li>
        ))}
      </ul>
      {chosen ? (
        <ColourDialog
          open
          level="type"
          current={chosen.colour}
          inherited={resolveColour({ appointmentKey: null, typeKey: null, kind: chosen.kind }).key}
          onPick={(k) => void pick(k)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
