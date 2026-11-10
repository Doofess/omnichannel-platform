import type { Appointment, Observance, Tour } from '@omni/api-contract';
import type { PlainDate } from '@omni/client-core';
import { TimeGrid } from './TimeGrid';

/** One day on the shared time grid. */
export function DayView(props: {
  day: PlainDate;
  appts: readonly Appointment[];
  observances: readonly Observance[];
  today: PlainDate;
  nowIso: string;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onSlot?: ((day: PlainDate, minutes: number) => void) | undefined;
  onMove?: ((a: Appointment, startsAt: string) => void) | undefined;
  canDrag?: ((a: Appointment) => boolean) | undefined;
  tours?: readonly Tour[];
  selectedTourId?: string | null;
  onOpenTour?: ((id: string) => void) | undefined;
}) {
  const { day, ...rest } = props;
  return <TimeGrid days={[day]} {...rest} />;
}
