import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type DesktopBridge, type TitleBarTheme } from '../shared/bridge';

const VERSION_ARG = '--desktop-app-version=';
const appVersion = process.argv.find((a) => a.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? '0.0.0';

const bridge: DesktopBridge = {
  appVersion,
  window: {
    platform: 'win32',
    setTitleBarTheme: (theme: TitleBarTheme) => ipcRenderer.invoke(CHANNELS.windowSetTitleBarTheme, theme),
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);
