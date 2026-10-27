import type { DesktopBridge } from './bridge';

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}

export {};
