import type { CSSProperties, MouseEvent } from 'react';
import type { Appointment } from '@omni/api-contract';
import { formatRange, type Laned } from '@omni/client-core';
import type { DragHandlers } from './useDragMove';

/** The shortest a block is drawn, so a half-hour session stays a target the pointer can hit. Lanes follow it. */
export const MIN_BLOCK = 24;
const TIME_MIN_HEIGHT = 40;

/** The colour of an appointment's start edge: its type or personal colour, grey once cancelled. */
export const appointmentHue = (a: Appointment): string => (a.status === 'cancelled' ? 'var(--muted)' : `var(--palette-${a.colour.key})`);

export function AppointmentBlock({
  laned,
  name,
  selected,
  onOpen,
  drag,
  dragging = false,
  consumeClick,
}: {
  laned: Laned;
  name: string;
  selected: boolean;
  onOpen: (id: string) => void;
  /** Pointer handlers when the block may be dragged to another time (its row allows move); absent otherwise. */
  drag?: DragHandlers | undefined;
  /** This block is the one being dragged: it stays where it is, faded, while the ghost shows the target. */
  dragging?: boolean;
  /** True right after a drag: that click is the release of the drag and must not open the details. */
  consumeClick?: (() => boolean) | undefined;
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
    '--hue': appointmentHue(a),
  } as CSSProperties;
  return (
    <button
      type="button"
      className={`ab${cancelled ? ' ab-cancelled' : ''}${dragging ? ' ab-dragging' : ''}`}
      style={style}
      aria-label={`${name}, ${range}`}
      aria-pressed={selected}
      data-appt={a.id}
      data-top={item.top}
      data-lane={lane}
      data-lanes={lanes}
      data-draggable={drag ? 'true' : undefined}
      {...drag}
      onClick={(e: MouseEvent) => {
        if (consumeClick?.()) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onOpen(a.id);
      }}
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
