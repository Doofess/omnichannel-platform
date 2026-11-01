import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIdleMonitor } from '../../src/main/idle';

const MIN = 60_000;
let clock = 0;
const now = () => clock;
// Moves the injected clock and the fake timers together, one second at a time, as real time would.
const advance = (ms: number) => {
  for (let left = ms; left > 0; left -= 1000) {
    const step = Math.min(1000, left);
    clock += step;
    vi.advanceTimersByTime(step);
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => vi.useRealTimers());

function make(minutes = 15) {
  const power = new EventEmitter();
  const onWarn = vi.fn();
  const onExpire = vi.fn();
  const monitor = createIdleMonitor({ minutes, now, onWarn, onExpire, power });
  return { power, onWarn, onExpire, monitor };
}

describe('idle monitor', () => {
  it('warns 60 s before expiry, then expires', () => {
    const { onWarn, onExpire } = make(15);
    advance(14 * MIN - 1);
    expect(onWarn).not.toHaveBeenCalled();
    advance(1);
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onWarn).toHaveBeenCalledWith(60);
    advance(59_000);
    expect(onExpire).not.toHaveBeenCalled();
    advance(1000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('activity before the warning pushes expiry back', () => {
    const { onWarn, onExpire, monitor } = make(5);
    advance(3 * MIN);
    monitor.touch();
    advance(3 * MIN);
    expect(onWarn).not.toHaveBeenCalled();
    advance(MIN);
    expect(onWarn).toHaveBeenCalledTimes(1);
    advance(MIN);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('stay resets the timer', () => {
    const { onWarn, onExpire, monitor } = make(5);
    advance(4 * MIN);
    expect(onWarn).toHaveBeenCalledTimes(1);
    advance(30_000);
    monitor.stay();
    advance(59_000);
    expect(onExpire).not.toHaveBeenCalled();
    advance(5 * MIN);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(onWarn).toHaveBeenCalledTimes(2);
  });

  it('plain activity while the warning shows does not cancel it; only stay does', () => {
    const { onExpire, monitor } = make(5);
    advance(4 * MIN);
    monitor.touch();
    advance(MIN);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('resume after the idle time signs out immediately', () => {
    const { power, onWarn, onExpire } = make(15);
    // The machine slept: wall time passed but no timer ran.
    clock += 40 * MIN;
    power.emit('resume');
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(onWarn).not.toHaveBeenCalled();
  });

  it('unlock-screen after the idle time signs out immediately', () => {
    const { power, onExpire } = make(15);
    clock += 15 * MIN;
    power.emit('unlock-screen');
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('resume inside the warning window warns with the time left, not expire', () => {
    const { power, onWarn, onExpire } = make(15);
    clock += 14 * MIN + 30_000;
    power.emit('resume');
    expect(onExpire).not.toHaveBeenCalled();
    expect(onWarn).toHaveBeenCalledWith(30);
  });

  it('resume well inside the idle time does nothing', () => {
    const { power, onWarn, onExpire } = make(15);
    clock += 2 * MIN;
    power.emit('resume');
    expect(onWarn).not.toHaveBeenCalled();
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('expires only once', () => {
    const { power, onExpire } = make(5);
    advance(5 * MIN);
    power.emit('resume');
    advance(10 * MIN);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('stop cancels timers and power listeners', () => {
    const { power, onWarn, onExpire, monitor } = make(5);
    monitor.stop();
    advance(10 * MIN);
    power.emit('resume');
    expect(onWarn).not.toHaveBeenCalled();
    expect(onExpire).not.toHaveBeenCalled();
    expect(power.listenerCount('resume')).toBe(0);
    expect(power.listenerCount('unlock-screen')).toBe(0);
  });

  it('setMinutes applies to the time already idle', () => {
    const { onExpire, monitor } = make(30);
    advance(10 * MIN);
    monitor.setMinutes(10);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});
