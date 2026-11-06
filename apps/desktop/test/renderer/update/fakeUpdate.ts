import { vi } from 'vitest';
import type { UpdateState, UpdateStatus } from '../../../src/shared/bridge';

export const status = (
  state: UpdateState,
  over: Partial<Pick<UpdateStatus, 'required' | 'startup'>> = {},
): UpdateStatus => ({ state, required: false, startup: 'done', ...over });

/** window.desktop.update with the current status in `current`; `push` is what main's change event does. */
export function installUpdate(initial: UpdateStatus, startup: UpdateStatus = initial) {
  let current = initial;
  let listener: ((s: UpdateStatus) => void) | null = null;
  const update = {
    status: vi.fn(async () => current),
    startup: vi.fn(async () => startup),
    install: vi.fn(async () => ({ ok: true as const, data: null })),
    /** Reads the feed in main; `current` stands in for what that check found. */
    check: vi.fn(async () => current),
    onChanged: vi.fn((cb: (s: UpdateStatus) => void) => {
      listener = cb;
      return () => {
        listener = null;
      };
    }),
  };
  const w = window as unknown as { desktop: Record<string, unknown> };
  w.desktop = { ...w.desktop, update };
  return {
    update,
    push(next: UpdateStatus) {
      current = next;
      listener?.(next);
    },
    set(next: UpdateStatus) {
      current = next;
    },
  };
}
