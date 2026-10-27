import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { loadConfig } from './config';
import { registerAppProtocol } from './protocol';
import { createMainWindow, registerWindowIpc } from './window';

app.setAppUserModelId('il.gymbro.staff');

// Must run before the app is ready. Electron fuses are left for plan 3.
registerAppProtocol(join(__dirname, '../renderer'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  loadConfig(); // fail fast, naming the missing build-time variable (Task 5 uses the values)

  let main: BrowserWindow | null = null;

  app.on('second-instance', () => {
    if (!main) return;
    if (main.isMinimized()) main.restore();
    main.focus();
  });

  app.on('window-all-closed', () => app.quit());

  void app.whenReady().then(() => {
    registerWindowIpc();
    main = createMainWindow(app.getVersion());
    main.on('closed', () => {
      main = null;
    });
  });
}
