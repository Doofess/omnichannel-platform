import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { autoUpdater, CancellationToken } from 'electron-updater';
import type { Me } from '@omni/api-contract';
import { app, dialog, nativeImage, Notification, safeStorage, type BrowserWindow } from 'electron';
import { CHANNELS, type BridgeResult } from '../shared/bridge';
import { createApiBridge } from './api-bridge';
import { createAuthService, type AuthService } from './auth';
import { loadConfig } from './config';
import { createDiskImageCache, rememberedWipingImages, wipeWhenNobodyRemembered } from './image-cache';
import { createMediaFetch } from './media-fetch';
import { registerBridgeIpc } from './ipc';
import { orientBitmap } from './exif';
import { createMediaUpload, type MediaUpload } from './media-upload';
import { createTiles } from './tiles';
import { createInboxService, createToaster, summaryTitle } from './notify';
import { registerAppProtocol } from './protocol';
import { createRememberedStore, type RememberedCrypto } from './remembered';
import { createSettings, type Settings } from './settings';
import { createFileLogger } from './updateLog';
import { createUpdateService, type UpdateService } from './updater';
import { withDesktopVersion } from './version-header';
import { createMainWindow, registerWindowIpc } from './window';

// Fail fast, naming the missing build-time variable. The AppUserModelID follows the per-environment app id.
const config = loadConfig();
app.setAppUserModelId(config.appId);

// Must run before the app is ready. Electron fuses are set in electron-builder.yml.
registerAppProtocol(join(__dirname, '../renderer'));

/** The remembered-users file is encrypted as a whole with the OS key store (DPAPI on Windows). */
const deviceCrypto: RememberedCrypto = {
  async encrypt(plain) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Encryption is not available on this PC');
    return safeStorage.encryptStringAsync(plain);
  },
  async decrypt(encrypted) {
    let out = await safeStorage.decryptStringAsync(encrypted);
    // The key was rotated: Electron asks for one more decrypt to get the current text.
    if (out.shouldReEncrypt) out = await safeStorage.decryptStringAsync(encrypted);
    return out.result;
  },
};

/** A centred square, 96 px, as a JPEG data URL; null when the bytes are not an image. */
function shrinkPhoto(bytes: Uint8Array): string | null {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  const square = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  const small = square.resize({ width: 96, height: 96, quality: 'best' });
  return `data:image/jpeg;base64,${small.toJPEG(85).toString('base64')}`;
}

/**
 * The image as a JPEG of at most `maxEdge` px on its longest side (never enlarged), turned upright by the EXIF
 * `orientation` (the decoder ignores it); null when it does not decode.
 */
function toJpeg(bytes: Uint8Array, maxEdge: number, quality: number, orientation: number): Uint8Array | null {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const fitted =
    Math.max(width, height) > maxEdge
      ? image.resize(width >= height ? { width: maxEdge, quality: 'best' } : { height: maxEdge, quality: 'best' })
      : image;
  let upright = fitted;
  if (orientation !== 1) {
    // Shrunk first, so the pixels turned are at most maxEdge on a side. The bitmap is BGRA.
    const size = fitted.getSize();
    const turned = orientBitmap({ data: fitted.toBitmap(), width: size.width, height: size.height }, orientation);
    upright = nativeImage.createFromBitmap(Buffer.from(turned.data), { width: turned.width, height: turned.height });
  }
  return new Uint8Array(upright.toJPEG(Math.round(quality * 100)));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let main: BrowserWindow | null = null;
  let auth: AuthService | null = null;

  const send = (channel: string, payload: unknown) => {
    if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) main.webContents.send(channel, payload);
  };

  app.on('second-instance', () => {
    if (!main) return;
    if (main.isMinimized()) main.restore();
    main.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Closing the app signs out first (revokes the session on the server) but never waits longer than 3 s for it.
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting || !auth) return;
    quitting = true;
    event.preventDefault();
    void auth.signOut().finally(() => app.quit());
  });
  // An update install signs out itself, then calls this so its quitAndInstall is not held up by the handler above.
  const prepareQuit = () => {
    quitting = true;
  };
  // If the installer never takes over, closing the app must sign out again.
  const cancelQuit = () => {
    quitting = false;
  };

  void app.whenReady().then(() => {
    const userData = app.getPath('userData');
    let settings: Settings | null = null;
    let inbox: ReturnType<typeof createInboxService> | null = null;
    let upload: MediaUpload | null = null;
    let updates: UpdateService | null = null;
    // Downloaded pictures stay on this PC, encrypted, across sessions and people (D432). They are erased when no one is
    // remembered here any more: at start, and after a removal that leaves the list empty.
    const images = createDiskImageCache(join(userData, 'images'), deviceCrypto);
    const remembered = rememberedWipingImages(createRememberedStore(userData, deviceCrypto), images);
    void wipeWhenNobodyRemembered(remembered, images);
    const service = createAuthService({
      config,
      remembered,
      // Every API client the service builds sends the app version; the Supabase client keeps its own fetch (no header).
      // A 426 reaches the update service created below, so the callback is late-bound.
      fetch: withDesktopVersion((...a) => globalThis.fetch(...a), {
        apiUrl: config.apiUrl,
        version: app.getVersion(),
        onUpdateRequired: () => updates?.markRequired(),
      }),
      createSupabase: (url, key, options) => createClient(url, key, options),
      photoToDataUrl: shrinkPhoto,
      emitSessionEnded: (reason) => send(CHANNELS.authSessionEnded, reason),
      emitBranchEnded: (reason) => send(CHANNELS.branchEnded, reason),
      // The poller follows the chosen branch: it starts at the choice and stops when the branch is left.
      onBranchChosen: () => inbox?.branchChosen(),
      onBranchLeft: () => inbox?.signedOut(),
      onSignedIn: () => {
        inbox?.signedIn();
        void updates?.check();
      },
      onSignedOut: () => {
        inbox?.signedOut();
        // Prepared files and uploads in flight belong to the session that ended.
        upload?.clear();
      },
      emitIdleWarning: (secondsLeft) => send(CHANNELS.idleWarning, secondsLeft),
      idleMinutes: () => settings?.idleMinutes() ?? 15,
    });
    const api = createApiBridge(() => service.client());
    settings = createSettings(
      userData,
      async () => (await api.call('me', [])) as BridgeResult<Me>,
      (minutes) => service.setIdleMinutes(minutes),
    );
    auth = service;

    // Nothing downloads or installs by itself except the start-up step (D363); closing the app stays instant.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    // An updater error is absorbed by the service from the promises; the event must not go unhandled.
    autoUpdater.on('error', () => {});
    // Update problems on a gym PC are diagnosed from this file in the app's data folder.
    autoUpdater.logger = createFileLogger(join(userData, 'updater.log'));
    updates = createUpdateService({
      enabled: app.isPackaged,
      currentVersion: app.getVersion(),
      updater: autoUpdater,
      signOut: async () => {
        await service.signOut();
      },
      prepareQuit,
      cancelQuit,
      createCancellationToken: () => new CancellationToken(),
      emit: (status) => send(CHANNELS.updateChanged, status),
    });
    updates.startPolling();
    app.on('before-quit', () => updates?.noteQuit());

    // A click on a Windows notification brings the window forward, then tells the renderer which item to open.
    const toaster = createToaster({
      Notification,
      summaryTitle,
      onOpen: (id) => {
        if (main && !main.isDestroyed()) {
          if (main.isMinimized()) main.restore();
          main.show();
          main.focus();
        }
        send(CHANNELS.inboxOpen, id);
      },
    });
    inbox = createInboxService({
      getClient: () => service.client(),
      branchId: () => service.branch(),
      show: toaster,
      closeToasts: () => toaster.closeAll(),
    });

    registerWindowIpc();
    const media = createMediaFetch({
      storageOrigin: new URL(config.supabaseUrl).origin,
      fetch: (...a) => globalThis.fetch(...a),
      signedIn: () => service.client() !== null,
      images,
    });
    upload = createMediaUpload({
      storageOrigin: new URL(config.supabaseUrl).origin,
      branchId: () => service.branch() ?? config.pilotBranchId,
      fetch: (...a) => globalThis.fetch(...a),
      getClient: () => service.client(),
      pickFile: async (kind) => {
        const options = {
          properties: ['openFile' as const],
          filters: [{ name: kind === 'certificate' ? 'JPEG, PNG, PDF' : 'JPEG, PNG', extensions: kind === 'certificate' ? ['jpg', 'jpeg', 'png', 'pdf'] : ['jpg', 'jpeg', 'png'] }],
        };
        const picked = main && !main.isDestroyed() ? await dialog.showOpenDialog(main, options) : await dialog.showOpenDialog(options);
        return picked.canceled ? null : (picked.filePaths[0] ?? null);
      },
      files: { stat: async (path) => (await stat(path)).size, read: async (path) => new Uint8Array(await readFile(path)) },
      images: { toJpeg },
      now: () => Date.now(),
    });
    const tiles = createTiles({
      fetch: (...a) => globalThis.fetch(...a),
      userAgent: `OmniStaffDesktop/${app.getVersion()}`,
      signedIn: () => service.client() !== null,
    });
    registerBridgeIpc({ auth: service, api, settings, inbox, media: { ...media, ...upload }, tiles, update: updates });
    main = createMainWindow(app.getVersion(), { pilotBranchId: config.pilotBranchId });
    main.on('closed', () => {
      main = null;
    });
  });
}
