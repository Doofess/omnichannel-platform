import { compareVersions } from '@omni/api-contract';
import type { BridgeResult, UpdateState, UpdateStatus } from '../shared/bridge';

/** The slice of electron-updater's `autoUpdater` used here, so tests can fake it. */
export interface UpdaterPort {
  checkForUpdates(): Promise<{ updateInfo: { version: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  on(event: 'download-progress', cb: (p: { percent: number }) => void): void;
}

export interface UpdateDeps {
  /** False for an unpackaged or test build: the service never touches the network and shows nothing. */
  enabled: boolean;
  currentVersion: string;
  updater: UpdaterPort;
  /** Ends the session on the server before the installer takes over (the restart signs out, D252). */
  signOut: () => Promise<void>;
  /** Lets the next `before-quit` through, so the app really exits and the installer runs. */
  prepareQuit: () => void;
  emit: (status: UpdateStatus) => void;
  startupTimeoutMs?: number;
  /** A start-up download with no progress for this long gives up on the start-up screen (default 30 s). */
  stallMs?: number;
  intervalMs?: number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}

export type UpdateService = ReturnType<typeof createUpdateService>;

const percentOf = (raw: number): number => (Number.isFinite(raw) ? Math.min(100, Math.max(0, Math.floor(raw))) : 0);
const ok = (): BridgeResult<null> => ({ ok: true, data: null });

/**
 * The app-update state machine (D362-D364). It checks, offers (`available`) and never downloads on its own except at
 * start-up (`runStartup`, D363). Every failure of the feed or the download is absorbed into the state: the service
 * never rejects and never blocks the app.
 */
export function createUpdateService(deps: UpdateDeps) {
  const { enabled, currentVersion, updater } = deps;
  const startupTimeoutMs = deps.startupTimeoutMs ?? 5000;
  const stallMs = deps.stallMs ?? 30_000;
  const intervalMs = deps.intervalMs ?? 3_600_000;
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;

  let state: UpdateState = enabled ? { kind: 'none' } : { kind: 'off' };
  let required = false;
  let startup: 'pending' | 'done' = enabled ? 'pending' : 'done';
  let startupRun: Promise<UpdateStatus> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** Re-arms the start-up stall watchdog; set only while start-up waits on a download. */
  let onProgress: (() => void) | null = null;
  /** Start-up stopped waiting for its download: when it finishes it waits for a click instead of installing. */
  let detached = false;

  const status = (): UpdateStatus => ({ state, required, startup });
  const publish = (): void => deps.emit(status());
  const set = (next: UpdateState): void => {
    state = next;
    publish();
  };
  const busy = (): boolean => state.kind === 'downloading' || state.kind === 'installing';

  updater.on('download-progress', (p) => {
    if (state.kind !== 'downloading') return;
    onProgress?.();
    const percent = percentOf(p.percent);
    if (percent !== state.percent) set({ kind: 'downloading', version: state.version, percent });
  });

  /** Reads the feed. Never rejects: a broken feed leaves the state as it was (`checking` falls back to `none`). */
  async function check(): Promise<void> {
    if (!enabled || busy()) return;
    if (state.kind === 'none') set({ kind: 'checking' });
    try {
      const result = await updater.checkForUpdates();
      if (busy()) return;
      const version = result?.updateInfo.version;
      if (version !== undefined && compareVersions(version, currentVersion) > 0) {
        // A failed download of this very version keeps its failed state (and its icon) until the next click.
        if (!(state.kind === 'failed' && state.version === version) && !(state.kind === 'available' && state.version === version)) {
          set({ kind: 'available', version });
        }
      } else if (state.kind !== 'none') {
        set({ kind: 'none' });
      }
    } catch {
      if (state.kind === 'checking') set({ kind: 'none' });
    }
  }

  /** Downloads the offered version, signs out, then hands over to the installer. Only `available` or `failed` starts. */
  async function install(): Promise<BridgeResult<null>> {
    if (state.kind !== 'available' && state.kind !== 'failed') return ok(); // already underway, or nothing to install
    const version = state.version;
    set({ kind: 'downloading', version, percent: 0 });
    try {
      await updater.downloadUpdate();
    } catch {
      detached = false;
      set({ kind: 'failed', version });
      return { ok: false, network: true };
    }
    if (detached) {
      // The user is signed in by now; installing would sign them out unasked. The click installs from the cache.
      detached = false;
      set({ kind: 'available', version });
      return ok();
    }
    set({ kind: 'installing', version });
    // A sign-out that fails must not keep the installer from running; auth caps its own wait.
    await deps.signOut().catch(() => {});
    deps.prepareQuit();
    updater.quitAndInstall(true, true);
    return ok();
  }

  function runStartup(): Promise<UpdateStatus> {
    startupRun ??= (async () => {
      if (!enabled) return status();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<true>((resolve) => {
        timer = setTimer(() => resolve(true), startupTimeoutMs);
      });
      const outcome = await Promise.race([check().then(() => false as const), timedOut]);
      clearTimer(timer);
      if (outcome && state.kind === 'checking') state = { kind: 'none' };
      if (!outcome && state.kind === 'available') {
        let stallTimer: ReturnType<typeof setTimeout> | undefined;
        const stalled = new Promise<true>((resolve) => {
          const arm = (): void => {
            clearTimer(stallTimer);
            stallTimer = setTimer(() => resolve(true), stallMs);
          };
          onProgress = arm;
          arm();
        });
        const gaveUp = await Promise.race([install().then(() => false as const), stalled]);
        clearTimer(stallTimer);
        onProgress = null;
        if (gaveUp) detached = true;
      }
      // While the installer takes over, sign-in must not appear: startup stays pending.
      if (state.kind !== 'installing') startup = 'done';
      publish();
      return status();
    })();
    return startupRun;
  }

  function startPolling(): void {
    if (!enabled || pollTimer) return;
    const tick = (): void => {
      pollTimer = setTimer(tick, intervalMs);
      void check();
    };
    pollTimer = setTimer(tick, intervalMs);
  }

  function stopPolling(): void {
    if (pollTimer) clearTimer(pollTimer);
    pollTimer = null;
  }

  function markRequired(): void {
    if (required) return;
    required = true;
    publish();
  }

  return { status, runStartup, check, install, markRequired, startPolling, stopPolling };
}
