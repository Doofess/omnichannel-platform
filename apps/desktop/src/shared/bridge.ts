// The only surface the sandboxed renderer sees (window.desktop). Tasks 5-9 extend DesktopBridge, CHANNELS and
// BRIDGE_KEYS together; the smoke test compares Object.keys(window.desktop) with BRIDGE_KEYS.

/** Every IPC channel name, `desktop:<area>:<op>`. Main handles each one and validates the sender. */
export const CHANNELS = Object.freeze({
  windowSetTitleBarTheme: 'desktop:window:setTitleBarTheme',
} as const);

export type TitleBarTheme = 'light' | 'dark';

export interface DesktopBridge {
  appVersion: string;
  window: {
    platform: 'win32';
    setTitleBarTheme(theme: TitleBarTheme): Promise<void>;
  };
}

/** Top-level keys of DesktopBridge. The type check below fails when a key of DesktopBridge is missing here. */
export const BRIDGE_KEYS = ['appVersion', 'window'] as const satisfies readonly (keyof DesktopBridge)[];

type MissingBridgeKeys = Exclude<keyof DesktopBridge, (typeof BRIDGE_KEYS)[number]>;
export const bridgeKeysAreComplete: MissingBridgeKeys extends never ? true : never = true;
