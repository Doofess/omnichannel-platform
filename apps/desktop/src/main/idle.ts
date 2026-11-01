import { powerMonitor } from 'electron';

export const IDLE_WARNING_S = 60;

/** The two events of electron's powerMonitor that this module listens to. */
export interface PowerLike {
  on(event: 'resume' | 'unlock-screen', listener: () => void): unknown;
  off(event: 'resume' | 'unlock-screen', listener: () => void): unknown;
}

export interface IdleMonitor {
  /** Keyboard or mouse input. Ignored while the warning shows: only `stay` cancels a warning. */
  touch(): void;
  /** The user chose to stay signed in. */
  stay(): void;
  setMinutes(minutes: number): void;
  stop(): void;
}

/**
 * Warns 60 s before `minutes` of no input and then expires. A timer alone is not enough: Node timers can stop
 * while the PC sleeps, so on `resume` and `unlock-screen` the elapsed time is checked against the clock and a
 * session that should already be over ends at once (plan 23, Review Focus 3).
 */
export function createIdleMonitor(o: {
  minutes: number;
  now?: () => number;
  onWarn: (secondsLeft: number) => void;
  onExpire: () => void;
  power?: PowerLike | undefined;
}): IdleMonitor {
  const now = o.now ?? (() => Date.now());
  const power: PowerLike | undefined = o.power ?? (powerMonitor as PowerLike | undefined);
  let minutes = o.minutes;
  let lastActivity = now();
  let warned = false;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  function check(): void {
    if (done) return;
    clear();
    const limit = minutes * 60_000;
    const elapsed = now() - lastActivity;
    if (elapsed >= limit) {
      done = true;
      detach();
      o.onExpire();
      return;
    }
    const warnAt = limit - IDLE_WARNING_S * 1000;
    if (elapsed >= warnAt) {
      if (!warned) {
        warned = true;
        o.onWarn(Math.ceil((limit - elapsed) / 1000));
      }
      timer = setTimeout(check, limit - elapsed);
    } else {
      timer = setTimeout(check, warnAt - elapsed);
    }
    timer.unref?.();
  }

  const onWake = () => check();
  function detach(): void {
    clear();
    power?.off('resume', onWake);
    power?.off('unlock-screen', onWake);
  }
  power?.on('resume', onWake);
  power?.on('unlock-screen', onWake);
  check();

  return {
    touch() {
      if (done || warned) return;
      lastActivity = now();
      check();
    },
    stay() {
      if (done) return;
      lastActivity = now();
      warned = false;
      check();
    },
    setMinutes(next) {
      minutes = next;
      check();
    },
    stop() {
      done = true;
      detach();
    },
  };
}
