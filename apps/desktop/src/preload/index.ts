import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type BranchEndReason, type DesktopBridge, type SessionEndReason, type TitleBarTheme, type UpdateStatus } from '../shared/bridge';

const VERSION_ARG = '--desktop-app-version=';
const appVersion = process.argv.find((a) => a.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? '0.0.0';

const arg = (prefix: string): string => process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length) ?? '';

const ACTIVITY_THROTTLE_MS = 5000;
let lastActivityPing = 0;

const REASONS: readonly string[] = ['signed_out', 'idle', 'revoked', 'access_off', 'branch_signed_out'] satisfies SessionEndReason[];
const BRANCH_REASONS: readonly string[] = ['access_off', 'branch_signed_out'] satisfies BranchEndReason[];

/** Subscribes to a main-to-renderer event. The IPC event object (and its `sender`) is never passed on. */
function subscribe<T>(channel: string, accept: (payload: unknown) => payload is T, cb: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: unknown) => {
    if (accept(payload)) cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const isUpdateStatus = (p: unknown): p is UpdateStatus =>
  typeof p === 'object' && p !== null && 'state' in p && 'required' in p && 'startup' in p;

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const bridge: DesktopBridge = {
  appVersion,
  branch: {
    pilotBranchId: arg('--desktop-pilot-branch-id='),
    choose: (branchId) => invoke(CHANNELS.branchChoose, branchId),
    onEnded: (cb) =>
      subscribe(CHANNELS.branchEnded, (p): p is BranchEndReason => typeof p === 'string' && BRANCH_REASONS.includes(p), cb),
  },
  window: {
    platform: 'win32',
    setTitleBarTheme: (theme: TitleBarTheme) => ipcRenderer.invoke(CHANNELS.windowSetTitleBarTheme, theme),
  },
  auth: {
    remembered: () => invoke(CHANNELS.authRemembered),
    quickStart: (accountId, locale) => invoke(CHANNELS.authQuickStart, accountId, locale),
    quickVerify: (accountId, challengeId, code) => invoke(CHANNELS.authQuickVerify, accountId, challengeId, code),
    forget: (accountId) => invoke(CHANNELS.authForget, accountId),
    signOut: () => invoke(CHANNELS.authSignOut),
    signInStart: (phoneE164, locale) => invoke(CHANNELS.authSignInStart, phoneE164, locale),
    signInVerify: (challengeId, code) => invoke(CHANNELS.authSignInVerify, challengeId, code),
    deskOpen: (phoneE164) => invoke(CHANNELS.authDeskOpen, phoneE164),
    deskStatus: () => invoke(CHANNELS.authDeskStatus),
    deskWithdraw: () => invoke(CHANNELS.authDeskWithdraw),
    pinSignIn: (accountId, pin) => invoke(CHANNELS.authPinSignIn, accountId, pin),
    setPin: (pin) => invoke(CHANNELS.authSetPin, pin),
    changePin: (currentPin, pin) => invoke(CHANNELS.authChangePin, currentPin, pin),
    onSessionEnded: (cb) =>
      subscribe(CHANNELS.authSessionEnded, (p): p is SessionEndReason => typeof p === 'string' && REASONS.includes(p), cb),
  },
  api: {
    call: ((method: string, ...args: unknown[]) => invoke(CHANNELS.apiCall, method, args)) as DesktopBridge['api']['call'],
  },
  settings: {
    idleMinutes: () => invoke(CHANNELS.settingsIdleMinutes),
    setIdleMinutes: (minutes) => invoke(CHANNELS.settingsSetIdleMinutes, minutes),
  },
  idle: {
    onWarning: (cb) => subscribe(CHANNELS.idleWarning, (p): p is number => typeof p === 'number', cb),
    stay: () => invoke(CHANNELS.idleStay),
  },
  inbox: {
    onOpen: (cb) => subscribe(CHANNELS.inboxOpen, (p): p is string | null => p === null || typeof p === 'string', cb),
    unreadCount: (role) => invoke(CHANNELS.inboxUnreadCount, role),
  },
  media: {
    image: (url, keep) => invoke(CHANNELS.mediaImage, url, keep === true),
    file: (url) => invoke(CHANNELS.mediaFile, url),
    choose: (kind) => invoke(CHANNELS.mediaChoose, kind),
    fromBytes: (kind, bytes) => invoke(CHANNELS.mediaFromBytes, kind, bytes),
    upload: (token, purpose, role) => invoke(CHANNELS.mediaUpload, token, purpose, role),
    discard: async (token) => {
      await invoke(CHANNELS.mediaDiscard, token).catch(() => {});
    },
  },
  map: {
    tile: (z, x, y) => invoke(CHANNELS.mapTile, z, x, y),
  },
  update: {
    status: () => invoke(CHANNELS.updateStatus),
    startup: () => invoke(CHANNELS.updateStartup),
    install: () => invoke(CHANNELS.updateInstall),
    check: () => invoke(CHANNELS.updateCheck),
    onChanged: (cb) => subscribe(CHANNELS.updateChanged, isUpdateStatus, cb),
  },
  activity: () => {
    const now = Date.now();
    if (now - lastActivityPing < ACTIVITY_THROTTLE_MS) return;
    lastActivityPing = now;
    void invoke(CHANNELS.activityPing).catch(() => {});
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);
