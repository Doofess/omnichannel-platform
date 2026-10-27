import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function installBridge() {
  const setTitleBarTheme = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme },
  };
  return { setTitleBarTheme };
}

export function stubMatchMedia(matches: (query: string) => boolean) {
  window.matchMedia = ((query: string) => ({
    matches: matches(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

export function setNavigatorLanguage(lang: string) {
  Object.defineProperty(window.navigator, 'language', { value: lang, configurable: true });
}

let mounted: { root: Root; host: HTMLElement } | null = null;

export function render(ui: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(ui));
  mounted = { root, host };
  return host;
}

export function cleanup() {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.host.remove();
  mounted = null;
}
