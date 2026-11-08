import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { DesktopQuickSessionBody, SignInCodeBody } from '@omni/api-contract';
import { STAFF_ROLES } from '@omni/booking-domain';
import type { MediaPurpose } from '@omni/booking-domain/profile';
import { CHANNELS, type BridgeResult, type FileKind } from '../shared/bridge';
import { invalidRequest, type ApiBridge } from './api-bridge';
import type { AuthService } from './auth';
import type { MediaFetch } from './media-fetch';
import type { MediaUpload } from './media-upload';
import type { InboxService } from './notify';
import type { Settings } from './settings';
import type { Tiles } from './tiles';
import type { UpdateService } from './updater';
import { isTrustedSender } from './window';

export interface BridgeServices {
  auth: AuthService;
  api: ApiBridge;
  settings: Settings;
  inbox: Pick<InboxService, 'unreadCount'>;
  media: Pick<MediaFetch, 'image' | 'file'> & Pick<MediaUpload, 'choose' | 'fromBytes' | 'upload' | 'discard'>;
  tiles: Tiles;
  update: Pick<UpdateService, 'status' | 'runStartup' | 'install' | 'check'>;
}

const MAX_TEXT = 1024;
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_TEXT;
/** A signed Storage link: a token makes it long, but never this long. Main checks the rest. */
const MAX_LINK = 4096;
const link = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_LINK;
const locale = (v: unknown): v is 'he' | 'en' => v === 'he' || v === 'en';
const PIN_RE = /^\d{4}$/;
const pin = (v: unknown): v is string => typeof v === 'string' && PIN_RE.test(v);
// The code and challenge id use the contract's own schemas (the desktop quick sign-in body), so zod is not a direct dependency here.
const sixDigits = (v: unknown): v is string => DesktopQuickSessionBody.shape.code.safeParse(v).success;
const guid = (v: unknown): v is string => DesktopQuickSessionBody.shape.challenge_id.safeParse(v).success;
const phone = (v: unknown): v is string => SignInCodeBody.shape.phone_e164.safeParse(v).success;
const fileKind = (v: unknown): v is FileKind => v === 'photo' || v === 'certificate' || v === 'preview';
const PURPOSES: readonly string[] = ['staff_photo', 'staff_background', 'certificate_file', 'certificate_preview', 'branch_background', 'branch_gallery'] satisfies MediaPurpose[];
const ROLES = ['member', ...STAFF_ROLES] as const;
// Dropped bytes are checked for size (and everything else) in main; the IPC layer only checks the type.

/**
 * Registers the handlers for everything except `window` (see window.ts). Every handler:
 * 1. refuses a sender that is not a frame of our own renderer (`isTrustedSender`),
 * 2. validates the type of each argument, answering INVALID_REQUEST when one is wrong,
 * 3. calls the module without the event, so a module can never reach the renderer through it.
 */
export function registerBridgeIpc({ auth, api, settings, inbox, media, tiles, update }: BridgeServices): void {
  const handle = (channel: string, run: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted sender');
      return run(...args);
    });
  };
  const ok = (): BridgeResult<null> => ({ ok: true, data: null });

  handle(CHANNELS.authSignIn, (email, password) =>
    text(email) && text(password) ? auth.signIn(email, password) : invalidRequest(),
  );
  handle(CHANNELS.authSignUp, (email, password) =>
    text(email) && text(password) ? auth.signUp(email, password) : invalidRequest(),
  );
  handle(CHANNELS.authResetPassword, (email) => (text(email) ? auth.resetPassword(email) : invalidRequest()));
  handle(CHANNELS.authStartDesktopCode, (l) => (locale(l) ? auth.startDesktopCode(l) : invalidRequest()));
  handle(CHANNELS.authVerifyDesktopCode, (challengeId, code) =>
    text(challengeId) && text(code) ? auth.verifyDesktopCode(challengeId, code) : invalidRequest(),
  );
  handle(CHANNELS.authRemembered, () => auth.remembered());
  handle(CHANNELS.authQuickStart, (accountId, l) =>
    text(accountId) && locale(l) ? auth.quickStart(accountId, l) : invalidRequest(),
  );
  handle(CHANNELS.authQuickVerify, (accountId, challengeId, code) =>
    text(accountId) && text(challengeId) && text(code) ? auth.quickVerify(accountId, challengeId, code) : invalidRequest(),
  );
  handle(CHANNELS.authForget, (accountId) => (text(accountId) ? auth.forget(accountId) : invalidRequest()));
  handle(CHANNELS.authSignOut, () => auth.signOut());
  handle(CHANNELS.authSignInStart, (phoneE164, l) => (phone(phoneE164) && locale(l) ? auth.signInStart(phoneE164, l) : invalidRequest()));
  handle(CHANNELS.authSignInVerify, (challengeId, code) =>
    guid(challengeId) && sixDigits(code) ? auth.signInVerify(challengeId, code) : invalidRequest(),
  );
  handle(CHANNELS.authDeskOpen, (phoneE164) => (phone(phoneE164) ? auth.deskOpen(phoneE164) : invalidRequest()));
  handle(CHANNELS.authDeskStatus, () => auth.deskStatus());
  handle(CHANNELS.authDeskWithdraw, () => auth.deskWithdraw());
  // A refused PIN is never echoed: invalidRequest() carries no value.
  handle(CHANNELS.authPinSignIn, (accountId, p) => (text(accountId) && pin(p) ? auth.pinSignIn(accountId, p) : invalidRequest()));
  handle(CHANNELS.authSetPin, (p) => (pin(p) ? auth.setPin(p) : invalidRequest()));
  handle(CHANNELS.authChangePin, (current, p) => (pin(current) && pin(p) ? auth.changePin(current, p) : invalidRequest()));

  handle(CHANNELS.apiCall, (method, args) => api.call(method, args));

  handle(CHANNELS.settingsIdleMinutes, (): BridgeResult<number> => ({ ok: true, data: settings.idleMinutes() }));
  handle(CHANNELS.settingsSetIdleMinutes, (minutes) =>
    typeof minutes === 'number' ? settings.setIdleMinutes(minutes) : invalidRequest(),
  );

  handle(CHANNELS.inboxUnreadCount, () => inbox.unreadCount());

  handle(CHANNELS.mediaImage, (url) => (link(url) ? media.image(url) : invalidRequest()));
  handle(CHANNELS.mediaFile, (url) => (link(url) ? media.file(url) : invalidRequest()));

  handle(CHANNELS.mediaChoose, (kind) => (kind === 'photo' || kind === 'certificate' ? media.choose(kind) : invalidRequest()));
  handle(CHANNELS.mediaFromBytes, (kind, bytes) =>
    fileKind(kind) && bytes instanceof Uint8Array ? media.fromBytes(kind, bytes) : invalidRequest(),
  );
  handle(CHANNELS.mediaUpload, (token, purpose, role) =>
    text(token) && typeof purpose === 'string' && PURPOSES.includes(purpose) && typeof role === 'string' && (ROLES as readonly string[]).includes(role)
      ? media.upload(token, purpose as MediaPurpose, role as (typeof ROLES)[number])
      : invalidRequest(),
  );
  handle(CHANNELS.mediaDiscard, (token) => {
    if (text(token)) media.discard(token);
    return ok();
  });

  handle(CHANNELS.mapTile, (z, x, y) =>
    typeof z === 'number' && typeof x === 'number' && typeof y === 'number' ? tiles.tile(z, x, y) : invalidRequest(),
  );

  handle(CHANNELS.updateStatus, () => update.status());
  handle(CHANNELS.updateStartup, () => update.runStartup());
  handle(CHANNELS.updateInstall, () => update.install());
  handle(CHANNELS.updateCheck, async () => {
    await update.check();
    return update.status();
  });

  handle(CHANNELS.idleStay, () => {
    auth.stay();
    return ok();
  });
  handle(CHANNELS.activityPing, () => {
    auth.touch();
  });
}
