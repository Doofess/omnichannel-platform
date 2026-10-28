import type { CSSProperties } from 'react';
import { formatRange, type Laned } from '@omni/client-core';

/** The shortest a block is drawn, so a half-hour session stays a target the pointer can hit. Lanes follow it. */
export const MIN_BLOCK = 24;
const TIME_MIN_HEIGHT = 40;

export function AppointmentBlock({
  laned,
  name,
  selected,
  onOpen,
}: {
  laned: Laned;
  name: string;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  const { item, lane, lanes } = laned;
  const a = item.appt!;
  const range = formatRange(a.starts_at, a.ends_at);
  const cancelled = a.status === 'cancelled';
  const style = {
    '--top': `${item.top}px`,
    '--h': `${Math.max(item.height, MIN_BLOCK)}px`,
    '--lane': lane,
    '--lanes': lanes,
    '--hue': cancelled ? 'var(--muted)' : `var(--palette-${a.colour.key})`,
  } as CSSProperties;
  return (
    <button
      type="button"
      className={`ab${cancelled ? ' ab-cancelled' : ''}`}
      style={style}
      aria-label={`${name}, ${range}`}
      aria-pressed={selected}
      data-appt={a.id}
      data-top={item.top}
      data-lane={lane}
      data-lanes={lanes}
      onClick={() => onOpen(a.id)}
    >
      <span className="ab-name" dir="auto">{name}</span>
      {item.height >= TIME_MIN_HEIGHT ? (
        <bdi className="ab-time" dir="ltr">
          {range}
        </bdi>
      ) : null}
    </button>
  );
}
