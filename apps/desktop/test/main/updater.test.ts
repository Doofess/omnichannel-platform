import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../../src/shared/bridge';
import { createUpdateService, type UpdaterPort } from '../../src/main/updater';

function setup(opts: { enabled?: boolean; found?: string | null } = {}) {
  const calls: string[] = [];
  let progress: (p: { percent: number }) => void = () => {};
  const updater = {
    checkForUpdates: vi.fn(async () => (opts.found === null ? null : { updateInfo: { version: opts.found ?? '0.2.0' } })),
    downloadUpdate: vi.fn(async () => {
      calls.push('download');
      return [];
    }),
    quitAndInstall: vi.fn((silent: boolean, run: boolean) => {
      calls.push(`quitAndInstall(${silent},${run})`);
    }),
    on: vi.fn((_event: 'download-progress', cb: (p: { percent: number }) => void) => {
      progress = cb;
    }),
  };
  /** The next download waits until `finish()` (or `finish.reject()`) is called. */
  const holdDownload = () => {
    let finish: () => void = () => {};
    let reject: () => void = () => {};
    updater.downloadUpdate.mockImplementationOnce(
      () =>
        new Promise((resolve, rej) => {
          finish = () => {
            calls.push('download');
            resolve([]);
          };
          reject = () => rej(new Error('cancelled'));
        }),
    );
    return Object.assign(() => finish(), { reject: () => reject() });
  };
  /** One fake token per download, in order. */
  const tokens: { cancel: ReturnType<typeof vi.fn> }[] = [];
  const signOut = vi.fn(async () => {
    calls.push('signOut');
  });
  const prepareQuit = vi.fn(() => {
    calls.push('prepareQuit');
  });
  const cancelQuit = vi.fn();
  const emitted: UpdateStatus[] = [];
  const service = createUpdateService({
    enabled: opts.enabled ?? true,
    currentVersion: '0.1.0',
    updater: updater as unknown as UpdaterPort,
    signOut,
    prepareQuit,
    cancelQuit,
    emit: (s) => emitted.push(s),
    createCancellationToken: () => {
      const token = { cancel: vi.fn() };
      tokens.push(token);
      return token;
    },
  });
  return { service, updater, holdDownload, tokens, signOut, prepareQuit, cancelQuit, emitted, calls, progress: (percent: number) => progress({ percent }) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('update service', () => {
  it('off_when_not_packaged', async () => {
    const t = setup({ enabled: false });
    expect(t.service.status().state.kind).toBe('off');
    expect(await t.service.runStartup()).toMatchObject({ state: { kind: 'off' }, startup: 'done' });
    await t.service.check();
    expect(t.updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it('check_sets_available_and_never_downloads', async () => {
    const t = setup({ found: '0.2.0' });
    await t.service.check();
    expect(t.service.status().state).toEqual({ kind: 'available', version: '0.2.0' });
    expect(t.updater.downloadUpdate).not.toHaveBeenCalled();
    expect(t.emitted.at(-1)?.state).toEqual({ kind: 'available', version: '0.2.0' });
  });

  it('same_or_older_version_is_none', async () => {
    for (const found of ['0.1.0', '0.0.9', null]) {
      const t = setup({ found });
      await t.service.check();
      expect(t.service.status().state.kind).toBe('none');
    }
  });

  it('a_stalled_startup_download_fails_and_goes_on_to_sign_in', async () => {
    const t = setup();
    const finish = t.holdDownload();
    const run = t.service.runStartup();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status()).toMatchObject({ state: { kind: 'downloading' }, startup: 'pending' });
    // Progress keeps the startup screen up; 30 s without any gives up on it.
    await vi.advanceTimersByTimeAsync(20_000);
    t.progress(10);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.service.status().startup).toBe('pending');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await run).toMatchObject({ state: { kind: 'failed', version: '0.2.0' }, startup: 'done' });
    expect(t.tokens[0]?.cancel).toHaveBeenCalledTimes(1);
    // A download that still settles later changes nothing: no sign-out, no installer.
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state).toEqual({ kind: 'failed', version: '0.2.0' });
    expect(t.signOut).not.toHaveBeenCalled();
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('a_startup_check_result_after_the_limit_becomes_available', async () => {
    const t = setup();
    let answer: (r: { updateInfo: { version: string } }) => void = () => {};
    t.updater.checkForUpdates.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const run = t.service.runStartup();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await run).toMatchObject({ state: { kind: 'none' }, startup: 'done' });
    answer({ updateInfo: { version: '0.2.0' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state).toEqual({ kind: 'available', version: '0.2.0' });
    expect(t.updater.downloadUpdate).not.toHaveBeenCalled();
    expect(t.emitted.at(-1)?.state).toEqual({ kind: 'available', version: '0.2.0' });
  });

  it('startup_installs_a_newer_version', async () => {
    const t = setup();
    const finish = t.holdDownload();
    const done = t.service.runStartup();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state).toEqual({ kind: 'downloading', version: '0.2.0', percent: 0 });
    t.progress(41.7);
    expect(t.service.status().state).toEqual({ kind: 'downloading', version: '0.2.0', percent: 41 });
    t.progress(250);
    expect(t.service.status().state).toMatchObject({ percent: 100 });
    t.progress(-3);
    expect(t.service.status().state).toMatchObject({ percent: 0 });
    finish();
    const result = await done;
    expect(result.state).toEqual({ kind: 'installing', version: '0.2.0' });
    expect(t.calls).toEqual(['download', 'signOut', 'prepareQuit', 'quitAndInstall(true,true)']);
  });

  it('startup_is_idempotent', async () => {
    const t = setup({ found: '0.1.0' });
    const a = t.service.runStartup();
    const b = t.service.runStartup();
    expect(await a).toBe(await b);
    expect(await t.service.runStartup()).toMatchObject({ startup: 'done' });
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  describe('startup_check_failure_or_timeout_goes_on_to_sign_in', () => {
    it('a rejected check', async () => {
      const t = setup();
      t.updater.checkForUpdates.mockRejectedValue(new Error('offline'));
      expect(await t.service.runStartup()).toMatchObject({ state: { kind: 'none' }, startup: 'done' });
      expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it('a check that never answers', async () => {
      const t = setup();
      t.updater.checkForUpdates.mockReturnValue(new Promise(() => {}));
      let result: UpdateStatus | null = null;
      void t.service.runStartup().then((s) => (result = s));
      await vi.advanceTimersByTimeAsync(4999);
      expect(result).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toMatchObject({ state: { kind: 'none' }, startup: 'done' });
    });

    it('a download that fails at startup', async () => {
      const t = setup();
      t.updater.downloadUpdate.mockRejectedValue(new Error('reset'));
      expect(await t.service.runStartup()).toMatchObject({ state: { kind: 'failed', version: '0.2.0' }, startup: 'done' });
      expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
      expect(t.signOut).not.toHaveBeenCalled();
    });
  });

  it('install_signs_out_then_quits_into_the_installer', async () => {
    const t = setup();
    await t.service.check();
    const finish = t.holdDownload();
    let release: () => void = () => {};
    t.signOut.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            t.calls.push('signOut');
            resolve();
          };
        }),
    );
    const first = t.service.install();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state.kind).toBe('downloading');
    // A second click while the first is running does nothing.
    expect(await t.service.install()).toEqual({ ok: true, data: null });
    expect(t.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    // The installer does not start before the sign-out has finished.
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state.kind).toBe('installing');
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    release();
    expect(await first).toEqual({ ok: true, data: null });
    expect(t.calls).toEqual(['download', 'signOut', 'prepareQuit', 'quitAndInstall(true,true)']);
    expect(t.service.status().state).toEqual({ kind: 'installing', version: '0.2.0' });
  });

  it('quit_and_install_that_never_quits_falls_back_to_failed_after_15s', async () => {
    const t = setup();
    const startup = t.service.runStartup();
    await vi.advanceTimersByTimeAsync(0);
    await startup;
    expect(t.service.status()).toMatchObject({ state: { kind: 'installing' }, startup: 'pending' });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(t.service.status().state.kind).toBe('installing');
    expect(t.cancelQuit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.service.status()).toMatchObject({ state: { kind: 'failed', version: '0.2.0' }, startup: 'done' });
    expect(t.cancelQuit).toHaveBeenCalledTimes(1);
    expect(t.emitted.at(-1)).toMatchObject({ state: { kind: 'failed' }, startup: 'done' });
  });

  it('the_fallback_is_cleared_when_the_app_really_quits', async () => {
    const t = setup();
    await t.service.check();
    await t.service.install();
    t.service.noteQuit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.service.status().state.kind).toBe('installing');
    expect(t.cancelQuit).not.toHaveBeenCalled();
  });

  it('a_quit_during_quit_and_install_means_no_fallback_is_armed', async () => {
    const t = setup();
    t.updater.quitAndInstall.mockImplementation(() => t.service.noteQuit());
    await t.service.check();
    await t.service.install();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.service.status().state.kind).toBe('installing');
  });

  it('install_still_quits_when_the_sign_out_fails', async () => {
    const t = setup();
    await t.service.check();
    t.signOut.mockRejectedValue(new Error('offline'));
    await t.service.install();
    expect(t.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('a_failed_download_returns_to_available', async () => {
    const t = setup();
    await t.service.check();
    t.updater.downloadUpdate.mockRejectedValueOnce(new Error('reset'));
    expect(await t.service.install()).toEqual({ ok: false, network: true });
    expect(t.service.status().state).toEqual({ kind: 'failed', version: '0.2.0' });
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    // The next click starts again.
    expect(await t.service.install()).toEqual({ ok: true, data: null });
    expect(t.updater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(t.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('a_stalled_click_download_is_cancelled_and_fails', async () => {
    const t = setup();
    await t.service.check();
    t.holdDownload();
    const click = t.service.install();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(t.tokens[0]?.cancel).not.toHaveBeenCalled();
    expect(t.service.status().state.kind).toBe('downloading');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.tokens[0]?.cancel).toHaveBeenCalledTimes(1);
    expect(t.service.status().state).toEqual({ kind: 'failed', version: '0.2.0' });
    expect(await click).toEqual({ ok: false, network: true });
    expect(t.emitted.at(-1)?.state).toEqual({ kind: 'failed', version: '0.2.0' });
    expect(t.updater.downloadUpdate).toHaveBeenCalledWith(t.tokens[0]);
  });

  it('a_download_settling_after_a_stall_changes_nothing', async () => {
    for (const how of ['resolve', 'reject'] as const) {
      const t = setup();
      await t.service.check();
      const finish = t.holdDownload();
      void t.service.install();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(t.service.status().state.kind).toBe('failed');
      const emits = t.emitted.length;
      if (how === 'resolve') finish();
      else finish.reject();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.service.status().state).toEqual({ kind: 'failed', version: '0.2.0' });
      expect(t.emitted.length).toBe(emits);
      expect(t.signOut).not.toHaveBeenCalled();
      expect(t.prepareQuit).not.toHaveBeenCalled();
      expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    }
  });

  it('progress_rearms_the_click_download_watchdog', async () => {
    const t = setup();
    await t.service.check();
    t.holdDownload();
    void t.service.install();
    await vi.advanceTimersByTimeAsync(20_000);
    t.progress(10);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.service.status().state).toMatchObject({ kind: 'downloading', percent: 10 });
    expect(t.tokens[0]?.cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.service.status().state.kind).toBe('failed');
    expect(t.tokens[0]?.cancel).toHaveBeenCalledTimes(1);
  });

  it('a_click_after_a_stall_starts_a_new_download', async () => {
    const t = setup();
    await t.service.check();
    const first = t.holdDownload();
    void t.service.install();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.service.status().state.kind).toBe('failed');
    const second = t.holdDownload();
    const click = t.service.install();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state).toEqual({ kind: 'downloading', version: '0.2.0', percent: 0 });
    expect(t.tokens).toHaveLength(2);
    expect(t.updater.downloadUpdate).toHaveBeenLastCalledWith(t.tokens[1]);
    // The first download dying late does not touch the second one.
    first.reject();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state.kind).toBe('downloading');
    second();
    expect(await click).toEqual({ ok: true, data: null });
    expect(t.tokens[1]?.cancel).not.toHaveBeenCalled();
    expect(t.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('check_while_downloading_or_installing_does_nothing', async () => {
    const t = setup();
    await t.service.check();
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    const finish = t.holdDownload();
    let release: () => void = () => {};
    t.signOut.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    const click = t.service.install();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state.kind).toBe('downloading');
    await t.service.check();
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(t.service.status().state.kind).toBe('downloading');
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().state.kind).toBe('installing');
    await t.service.check();
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(t.service.status().state.kind).toBe('installing');
    release();
    await click;
  });

  it('polling_checks_hourly_and_stops', async () => {
    const t = setup({ found: '0.1.0' });
    t.service.startPolling();
    t.service.startPolling();
    await vi.advanceTimersByTimeAsync(3_599_999);
    expect(t.updater.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    t.service.stopPolling();
    await vi.advanceTimersByTimeAsync(7_200_000);
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('required_is_sticky_and_emitted', () => {
    const t = setup();
    expect(t.service.status().required).toBe(false);
    t.service.markRequired();
    expect(t.service.status().required).toBe(true);
    expect(t.emitted.at(-1)?.required).toBe(true);
  });
});
