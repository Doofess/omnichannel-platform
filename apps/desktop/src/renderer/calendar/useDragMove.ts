import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Appointment } from '@omni/api-contract';
import { localDate, minutesFromDayStart, type PlainDate } from '@omni/client-core';
import { minutesAtY, SLOT_MINUTES, slotInstant } from './slot';

/** The pointer must travel this far (px) with the primary button held before a press becomes a drag. */
export const DRAG_THRESHOLD = 4;

/** Where a drop would land now: the target day, the start in minutes from local midnight, and its instant. */
export type DragGhost = { apptId: string; day: PlainDate; minutes: number; startsAt: string };

export type DragHandlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (e: PointerEvent<HTMLElement>) => void;
};

export type DragMoveOptions = {
  /** The day columns as drawn now, each with its rect. The target day is the one whose rect holds the pointer's x. */
  columns: () => { day: PlainDate; rect: DOMRect }[];
  grid: { startHour: number; endHour: number; pxPerHour: number };
  canDrag: (a: Appointment) => boolean;
  onDrop: (a: Appointment, startsAt: string) => void;
};

type Session = {
  appt: Appointment;
  pointerId: number;
  downX: number;
  downY: number;
  /** Pixels from the top of the block to where it was grabbed, so the block's top follows the pointer. */
  grab: number;
  minutes: number; // the appointment's length
  active: boolean;
  cancelled: boolean;
};

/**
 * Drag one appointment block to another day or time (Pointer Events with pointer capture, no drag-and-drop library).
 * Only the day and the start change: the provider and the length stay. The drag starts after 4 px with the primary
 * button; the start is the pointer's y snapped to 30 minutes and clamped so the whole block stays inside the grid
 * hours. Esc, a release outside the grid, or a drop on the original start do nothing. Pointer only: the keyboard path
 * is the Move button. The drop is handed to `onDrop` (the MoveDialog opens there and re-reads the appointment).
 */
export function useDragMove(opts: DragMoveOptions) {
  const latest = useRef(opts);
  latest.current = opts;
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const session = useRef<Session | null>(null);
  const swallow = useRef(false); // the click that follows a drag's release is not a click on the block
  const swallowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopKeys = useRef<(() => void) | null>(null);

  const targetOf = useCallback((s: Session, x: number, y: number): DragGhost | null => {
    const { columns, grid } = latest.current;
    const cols = columns();
    const col = cols.find((c) => x >= c.rect.left && x < c.rect.right);
    if (!col) return null;
    const top = Math.min(...cols.map((c) => c.rect.top));
    const bottom = Math.max(...cols.map((c) => c.rect.bottom));
    if (y < top || y >= bottom) return null;
    const { startHour, endHour, pxPerHour } = grid;
    const drawn = (endHour - startHour) * pxPerHour;
    const inColumn = Math.min(Math.max(y - col.rect.top - s.grab, 0), drawn - 1);
    const at = minutesAtY(inColumn, startHour, endHour, pxPerHour);
    if (at === null) return null;
    // The whole block stays inside the hours: the last start leaves room for the length, on the 30-minute grid.
    const last = Math.floor((endHour * 60 - s.minutes) / SLOT_MINUTES) * SLOT_MINUTES;
    const minutes = Math.max(startHour * 60, Math.min(at, last));
    return { apptId: s.appt.id, day: col.day, minutes, startsAt: slotInstant(col.day, minutes) };
  }, []);

  const end = useCallback(() => {
    stopKeys.current?.();
    stopKeys.current = null;
    session.current = null;
    setGhost(null);
  }, []);

  const startKeys = useCallback(() => {
    // Capture phase on the document runs before the calendar's own Esc handling: Esc ends the drag and nothing else.
    const onKey = (e: KeyboardEvent) => {
      const s = session.current;
      if (e.key !== 'Escape' || !s?.active || s.cancelled) return;
      e.preventDefault();
      e.stopPropagation();
      s.cancelled = true;
      setGhost(null);
    };
    document.addEventListener('keydown', onKey, true);
    stopKeys.current = () => document.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(
    () => () => {
      stopKeys.current?.();
      clearTimeout(swallowTimer.current);
    },
    [],
  );

  const release = (e: PointerEvent<HTMLElement>) => {
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* the capture is already gone */
    }
  };

  const bind = useCallback(
    (a: Appointment): DragHandlers | undefined => {
      if (!latest.current.canDrag(a)) return undefined;
      return {
        onPointerDown: (e) => {
          if (e.button !== 0 || e.isPrimary === false) return;
          swallow.current = false;
          const { columns, grid } = latest.current;
          const home = columns().find((c) => c.day.equals(localDate(a.starts_at)));
          const startPx = ((minutesFromDayStart(a.starts_at, localDate(a.starts_at)) - grid.startHour * 60) * grid.pxPerHour) / 60;
          session.current = {
            appt: a,
            pointerId: e.pointerId,
            downX: e.clientX,
            downY: e.clientY,
            grab: home ? e.clientY - home.rect.top - startPx : 0,
            minutes: Math.max(SLOT_MINUTES, Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000)),
            active: false,
            cancelled: false,
          };
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            /* a pointer that is already gone */
          }
        },
        onPointerMove: (e) => {
          const s = session.current;
          if (!s || s.pointerId !== e.pointerId || s.cancelled) return;
          if ((e.buttons & 1) === 0) {
            // The release was lost: the button is no longer held.
            end();
            return;
          }
          if (!s.active) {
            if (Math.hypot(e.clientX - s.downX, e.clientY - s.downY) < DRAG_THRESHOLD) return;
            s.active = true;
            startKeys();
          }
          const next = targetOf(s, e.clientX, e.clientY);
          setGhost((prev) => (prev && next && prev.day.equals(next.day) && prev.minutes === next.minutes ? prev : next));
        },
        onPointerUp: (e) => {
          const s = session.current;
          if (!s || s.pointerId !== e.pointerId) return;
          release(e);
          const drop = s.active && !s.cancelled ? targetOf(s, e.clientX, e.clientY) : null;
          if (s.active) {
            swallow.current = true; // the click that follows is the end of the drag, not a click on the block
            clearTimeout(swallowTimer.current);
            swallowTimer.current = setTimeout(() => (swallow.current = false), 250);
          }
          end();
          if (drop && Date.parse(drop.startsAt) !== Date.parse(s.appt.starts_at)) latest.current.onDrop(s.appt, drop.startsAt);
        },
        onPointerCancel: (e) => {
          if (session.current?.pointerId !== e.pointerId) return;
          release(e);
          end();
        },
        onLostPointerCapture: (e) => {
          if (session.current?.pointerId === e.pointerId) end();
        },
      };
    },
    [end, startKeys, targetOf],
  );

  return {
    /** Where a drop would land now, or null (no drag, cancelled, or outside the grid). */
    ghost,
    /** Pointer handlers for one block; undefined when it may not be dragged. */
    bind,
    /** True right after a drag (until the next press or a quarter second): the click is its release, not a click. */
    consumeClick: () => swallow.current,
    /** A drag is in progress or has just ended: an empty-time click is not a click. */
    busy: () => session.current?.active === true || swallow.current,
  };
}
