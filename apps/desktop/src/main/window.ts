import { join } from 'node:path';
import { BrowserWindow, ipcMain, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron';
import { tokens, type ThemeName } from '@omni/client-core/theme';
import { CHANNELS } from '../shared/bridge';
import { externalTarget } from './links';
import { isAppUrl, rendererUrl } from './protocol';

const TITLE_BAR_HEIGHT = 40;

function overlay(theme: ThemeName) {
  const t = tokens[theme];
  return { color: t.bg, symbolColor: t.text, height: TITLE_BAR_HEIGHT };
}

/** D144: the window follows the device until the renderer reports the Account choice. */
function deviceTheme(): ThemeName {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

/** True when an IPC message comes from a frame showing our own renderer (every handler checks it). */
export function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return typeof url === 'string' && isAppUrl(url);
}

/** Handlers for the window area of the bridge. Call once, after app ready. */
export function registerWindowIpc(): void {
  ipcMain.handle(CHANNELS.windowSetTitleBarTheme, (event, theme: unknown) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (theme !== 'light' && theme !== 'dark') throw new Error('Invalid theme');
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    win.setTitleBarOverlay(overlay(theme));
    win.setBackgroundColor(tokens[theme].bg);
  });
}

export function createMainWindow(appVersion: string, branch: { pilotBranchId: string; whatsAppUrl: string }): BrowserWindow {
  const theme = deviceTheme();
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(theme),
    backgroundColor: tokens[theme].bg,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      additionalArguments: [
        `--desktop-app-version=${appVersion}`,
        `--desktop-pilot-branch-id=${branch.pilotBranchId}`,
        `--desktop-branch-whatsapp-url=${branch.whatsAppUrl}`,
      ],
    },
  });

  const contents = win.webContents;
  const blockForeignNavigation = (event: { preventDefault(): void }, url: string) => {
    if (!isAppUrl(url)) event.preventDefault();
  };
  contents.on('will-navigate', blockForeignNavigation);
  contents.on('will-redirect', blockForeignNavigation);
  contents.on('will-frame-navigate', (details) => blockForeignNavigation(details, details.url));
  // The links that leave the app are the branch's own WhatsApp chat (the pending screen), wa.me chat links (the trainer
  // reminder) and what `isExternalHref` allows (staff social profiles, the branch's map links, the OpenStreetMap
  // credit); `externalTarget` decides. They open in the browser. The window itself is never opened.
  contents.setWindowOpenHandler(({ url }) => {
    // The browser gets the parsed address of a link, never the raw text that was checked.
    const target = externalTarget(url, branch.whatsAppUrl);
    if (target) void shell.openExternal(target);
    return { action: 'deny' };
  });

  // Everything except desktop notifications is refused.
  contents.session.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'notifications'));
  contents.session.setPermissionCheckHandler((_wc, permission) => permission === 'notifications');

  win.once('ready-to-show', () => win.show());
  void win.loadURL(rendererUrl());
  return win;
}
