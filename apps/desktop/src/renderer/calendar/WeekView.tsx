import type { Appointment, Observance, Tour } from '@omni/api-contract';
import type { PlainDate } from '@omni/client-core';
import { TimeGrid } from './TimeGrid';

/** Sunday to Saturday on the shared time grid; a day heading opens that day. */
export function WeekView(props: {
  days: readonly PlainDate[];
  appts: readonly Appointment[];
  observances: readonly Observance[];
  today: PlainDate;
  nowIso: string;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onDay: (d: PlainDate) => void;
  onSlot?: ((day: PlainDate, minutes: number) => void) | undefined;
  onMove?: ((a: Appointment, startsAt: string) => void) | undefined;
  canDrag?: ((a: Appointment) => boolean) | undefined;
  tours?: readonly Tour[];
  selectedTourId?: string | null;
  onOpenTour?: ((id: string) => void) | undefined;
}) {
  return <TimeGrid {...props} />;
}
