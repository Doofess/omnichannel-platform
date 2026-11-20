import type { CSSProperties } from 'react';
import type { AppointmentColour } from '@omni/api-contract';
import { COLOUR_KEYS, type ColourKey } from '@omni/booking-domain';
import { useLocale } from '../app/Providers';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import './appointments.css';

export type ColourDialogProps = {
  open: boolean;
  /**
   * Which override `current` reports: `appointment` (this appointment), `type` (every appointment of its type),
   * `trainee` (one member's sessions) or `couple` (a linked pair's sessions).
   */
  level?: 'appointment' | 'type' | 'trainee' | 'couple';
  /** The member's name in the title at `trainee` and `couple` level. */
  name?: string | undefined;
  /** The partner's name in the title at `couple` level. */
  partnerName?: string | undefined;
  current: AppointmentColour;
  /** What "default" gives: the type colour (or the kind default) at appointment level, the kind default at type level. */
  inherited?: ColourKey | undefined;
  /** Replaces the default text and hides its dot (the trainee and couple rows fall back to the session type). */
  defaultLabel?: string | undefined;
  /** A pick is being saved: the choices wait. */
  pending?: boolean;
  /** `null` is "default": it clears the viewer's own choice at this level. */
  onPick: (key: ColourKey | null) => void;
  onClose: () => void;
};

const dot = (key: ColourKey) => ({ '--swatch': `var(--palette-${key})` }) as CSSProperties;

/**
 * The colour picker (D246, phone ColourSheet): "default" first, naming the colour it falls back to, then the eleven palette
 * colours with their names. Every choice is a radio and the current one is checked, with a tick as well as a border, so
 * the state is never only a colour. A pick applies at once.
 */
export function ColourDialog({ open, level = 'appointment', name = '', partnerName = '', current, inherited, defaultLabel, pending = false, onPick, onClose }: ColourDialogProps) {
  const { t } = useLocale();
  const own = current.source === level;
  const title =
    level === 'type'
      ? t('colour.typeSheetTitle')
      : level === 'trainee'
        ? t('colour.traineeSheetTitle', { name })
        : level === 'couple'
          ? t('colour.coupleSheetTitle', { name, partner: partnerName })
          : t('colour.sheetTitle');
  const defaultText = defaultLabel ?? (inherited ? t('colour.defaultNamed', { name: t(`colour.name.${inherited}`) }) : t('colour.default'));
  return (
    <Dialog open={open} title={title} onClose={onClose} closeDisabled={pending}>
      <div className="colour-group" role="radiogroup" aria-label={title}>
        <button type="button" role="radio" className="colour-choice colour-default" data-colour="default" aria-checked={!own} disabled={pending} onClick={() => onPick(null)}>
          {inherited && defaultLabel === undefined ? <span className="colour-dot" style={dot(inherited)} aria-hidden="true" /> : null}
          <span>{defaultText}</span>
          {!own ? <Icon name="check" size={16} /> : null}
        </button>
        <div className="colour-grid">
          {COLOUR_KEYS.map((key) => (
            <button key={key} type="button" role="radio" className="colour-choice" data-colour={key} aria-checked={own && current.key === key} disabled={pending} onClick={() => onPick(key)}>
              <span className="colour-dot" style={dot(key)} aria-hidden="true" />
              <span>{t(`colour.name.${key}`)}</span>
              {own && current.key === key ? <Icon name="check" size={16} /> : null}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
