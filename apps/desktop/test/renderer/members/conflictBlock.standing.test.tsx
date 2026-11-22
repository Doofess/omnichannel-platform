import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dialogOf, must } from '../appointments/bookFixtures';
import { flush } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { calls, freezeToday, mountStanding, series } from './standingFixtures';

// The standing-series edit and stop forms send series.version. After a VERSION_CONFLICT they wait for the series read they
// asked for: a press during that read, or after it failed, sends no write and reads again; a read that brings a newer
// series version (and nothing else new) lets the next press send it.
beforeEach(() => {
  stubMatchMedia(() => false);
  freezeToday();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const conflict = { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };
const failedRead = { ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } };
const pencil = (scope: ParentNode, name: string) => click(must(scope.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`), `pencil ${name}`));
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flush();
};
const gated = () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release: () => act(async () => release()) };
};

describe.each([
  {
    name: 'edit',
    method: 'changeSeries',
    opener: 'Edit',
    title: 'Edit',
    confirm: 'Save',
    done: () => ({ series: series('sr1', { version: 5 }), occurrences: [] }),
  },
  {
    name: 'stop',
    method: 'stopSeries',
    opener: 'Stop',
    title: 'Stop a standing time',
    confirm: 'Confirm the stop',
    done: () => ({ series: series('sr1', { state: 'stopped', version: 5 }), cancelled: [] }),
  },
])('the $name form after a VERSION_CONFLICT', ({ method, opener, title, confirm, done }) => {
  /** The series list reads 3 at first; after the conflict the next read is `phase`: held, failed, or version 4. */
  function conflicted() {
    const g = gated();
    let phase: 'held' | 'failed' | 'ok' = 'ok';
    let armed = false;
    let writes = 0;
    const m = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: {
        [method]: () => (++writes === 1 ? conflict : done()),
        standingSeries: async () => {
          if (!armed) return [series('sr1')];
          if (phase === 'held') await g.gate;
          if (phase === 'failed') return failedRead;
          return [series('sr1', { version: 4 })];
        },
      },
    });
    return {
      ...m,
      g,
      /** The next read answers like `p`, from now on. */
      setPhase: (p: typeof phase) => {
        armed = true;
        phase = p;
      },
    };
  }
  const sent = (call: ReturnType<typeof vi.fn>) => calls(call, method).map((c) => (c[4] as { expected_version: number }).expected_version);
  const reads = (call: ReturnType<typeof vi.fn>) => calls(call, 'standingSeries').length;
  const open = async (host: HTMLElement) => {
    await settle();
    const sectionEl = must(host.querySelector<HTMLElement>('[data-testid="section-standing"]'), 'standing section');
    await (opener === 'Edit' ? pencil(sectionEl, opener) : press(sectionEl, opener));
    await settle();
    return must(dialogOf(host, title), `dialog ${title}`);
  };
  const confirmButton = (d: HTMLElement) => must(buttonByText(d, confirm), 'confirm');

  it('a press before the re-read lands sends no second write and starts another read', async () => {
    const { host, call, g, setPhase } = conflicted();
    const d = await open(host);
    setPhase('held');
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3]);
    const afterConflict = reads(call);
    expect(afterConflict).toBeGreaterThan(1);
    expect(confirmButton(d).disabled).toBe(false);
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3]);
    expect(reads(call)).toBeGreaterThan(afterConflict);
    await g.release();
    await settle();
    // The held reads have landed: the next press sends the version they brought.
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3, 4]);
  });

  it('a press after the re-read failed reads again and sends nothing', async () => {
    const { host, call, setPhase } = conflicted();
    const d = await open(host);
    setPhase('failed');
    await press(d, confirm);
    await settle();
    const afterFailure = reads(call);
    expect(sent(call)).toEqual([3]);
    expect(confirmButton(d).disabled).toBe(false);
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3]);
    expect(reads(call)).toBeGreaterThan(afterFailure);
    setPhase('ok');
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3]);
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3, 4]);
  });

  it('after a read that changes only the series version the press sends the new version', async () => {
    const { host, call, setPhase } = conflicted();
    const d = await open(host);
    setPhase('ok');
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3]);
    await press(d, confirm);
    await settle();
    expect(sent(call)).toEqual([3, 4]);
  });
});
