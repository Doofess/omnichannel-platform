import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import type { Me } from '@omni/api-contract';
import { app, nativeImage, Notification, safeStorage, type BrowserWindow } from 'electron';
import { CHANNELS, type BridgeResult } from '../shared/bridge';
import { createApiBridge } from './api-bridge';
import { createAuthService, type AuthService } from './auth';
import { loadConfig } from './config';
import { createMediaFetch } from './media-fetch';
import { registerBridgeIpc } from './ipc';
import { createInboxService, createToaster, summaryTitle } from './notify';
import { registerAppProtocol } from './protocol';
import { createRememberedStore, type RememberedCrypto } from './remembered';
import { createSettings, type Settings } from './settings';
import { createMainWindow, registerWindowIpc } from './window';

app.setAppUserModelId('il.gymbro.staff');

// Must run before the app is ready. Electron fuses are left for plan 3.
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const config = loadConfig(); // fail fast, naming the missing build-time variable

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

  void app.whenReady().then(() => {
    const userData = app.getPath('userData');
    let settings: Settings | null = null;
    let inbox: ReturnType<typeof createInboxService> | null = null;
    const service = createAuthService({
      config,
      remembered: createRememberedStore(userData, deviceCrypto),
      createSupabase: (url, key, options) => createClient(url, key, options),
      photoToDataUrl: shrinkPhoto,
      emitSessionEnded: (reason) => send(CHANNELS.authSessionEnded, reason),
      onSignedIn: () => inbox?.signedIn(),
      onSignedOut: () => inbox?.signedOut(),
      emitIdleWarning: (secondsLeft) => send(CHANNELS.idleWarning, secondsLeft),
      idleMinutes: () => settings?.idleMinutes() ?? 15,
    });
    const api = createApiBridge(() => service.client(), { adoptSession: (tokens) => service.adoptSession(tokens) });
    settings = createSettings(
      userData,
      async () => (await api.call('me', [])) as BridgeResult<Me>,
      (minutes) => service.setIdleMinutes(minutes),
    );
    auth = service;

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
      branchId: config.pilotBranchId,
      show: toaster,
      closeToasts: () => toaster.closeAll(),
    });

    registerWindowIpc();
    const media = createMediaFetch({
      storageOrigin: new URL(config.supabaseUrl).origin,
      fetch: (...a) => globalThis.fetch(...a),
      signedIn: () => service.client() !== null,
    });
    registerBridgeIpc({ auth: service, api, settings, inbox, media });
    main = createMainWindow(app.getVersion(), { pilotBranchId: config.pilotBranchId, whatsAppUrl: config.branchWhatsAppUrl });
    main.on('closed', () => {
      main = null;
    });
  });
}
