import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
  BrowserWindow: class {},
  nativeTheme: {},
  app: {},
  protocol: {},
  session: {},
}));

import { CHANNELS } from '../../src/shared/bridge';
import { registerBridgeIpc, type BridgeServices } from '../../src/main/ipc';

const ok = { ok: true, data: null };
function services() {
  const auth = {
    signIn: vi.fn(async () => ok),
    signUp: vi.fn(async () => ok),
    resetPassword: vi.fn(async () => ok),
    startDesktopCode: vi.fn(async () => ok),
    verifyDesktopCode: vi.fn(async () => ok),
    remembered: vi.fn(async () => ok),
    quickStart: vi.fn(async () => ok),
    quickVerify: vi.fn(async () => ok),
    forget: vi.fn(async () => ok),
    signOut: vi.fn(async () => ok),
    stay: vi.fn(),
    touch: vi.fn(),
  };
  const api = { call: vi.fn(async () => ok) };
  const settings = { idleMinutes: vi.fn(() => 15), setIdleMinutes: vi.fn(async () => ({ ok: true, data: 30 })) };
  const inbox = { unreadCount: vi.fn(async () => ({ ok: true, data: 3 })) };
  const media = {
    image: vi.fn(async () => ({ ok: true, data: 'data:image/png;base64,AA' })),
    file: vi.fn(async () => ok),
    choose: vi.fn(async () => ok),
    fromBytes: vi.fn(async () => ok),
    upload: vi.fn(async () => ({ ok: true, data: { media_id: 'm1' } })),
    discard: vi.fn(),
  };
  const tiles = { tile: vi.fn(async () => ({ ok: true, data: 'data:image/png;base64,AA' })) };
  const stat = { state: { kind: 'none' }, required: false, startup: 'done' };
  const update = { status: vi.fn(() => stat), runStartup: vi.fn(async () => stat), install: vi.fn(async () => ok), check: vi.fn(async () => {}) };
  return { auth, api, settings, inbox, media, tiles, update } as unknown as BridgeServices & {
    update: typeof update;
    auth: typeof auth;
    api: typeof api;
    settings: typeof settings;
    inbox: typeof inbox;
    media: typeof media;
    tiles: typeof tiles;
  };
}

const trusted = { senderFrame: { url: 'app://staff/index.html' } };
const foreign = { senderFrame: { url: 'https://evil.example/' } };
const invoke = (channel: string, event: unknown, ...args: unknown[]) => handlers.get(channel)!(event, ...args);

let s: ReturnType<typeof services>;
beforeEach(() => {
  handlers.clear();
  s = services();
  registerBridgeIpc(s);
});

describe('bridge ipc', () => {
  it('registers a handler for every channel except the window and event ones', () => {
    const registered = [...handlers.keys()].sort();
    const expected = Object.values(CHANNELS)
      .filter((c) => !c.startsWith('desktop:window:') && c !== CHANNELS.authSessionEnded && c !== CHANNELS.idleWarning && c !== CHANNELS.inboxOpen && c !== CHANNELS.updateChanged)
      .sort();
    expect(registered).toEqual(expected);
  });

  it('refuses a sender that is not our renderer, on every channel, without calling a module', () => {
    for (const channel of handlers.keys()) {
      expect(() => invoke(channel, foreign, 'a', 'b', 'c')).toThrow('Untrusted sender');
      expect(() => invoke(channel, { senderFrame: null })).toThrow('Untrusted sender');
      expect(() => invoke(channel, {})).toThrow('Untrusted sender');
    }
    for (const fn of Object.values(s.auth)) expect(fn).not.toHaveBeenCalled();
    expect(s.api.call).not.toHaveBeenCalled();
    expect(s.settings.setIdleMinutes).not.toHaveBeenCalled();
    expect(s.inbox.unreadCount).not.toHaveBeenCalled();
    expect(s.media.image).not.toHaveBeenCalled();
    expect(s.media.file).not.toHaveBeenCalled();
    expect(s.media.choose).not.toHaveBeenCalled();
    expect(s.media.fromBytes).not.toHaveBeenCalled();
    expect(s.media.upload).not.toHaveBeenCalled();
    expect(s.media.discard).not.toHaveBeenCalled();
    expect(s.tiles.tile).not.toHaveBeenCalled();
  });

  it('update_channels_require_a_trusted_sender', async () => {
    for (const channel of [CHANNELS.updateStatus, CHANNELS.updateStartup, CHANNELS.updateInstall, CHANNELS.updateCheck]) {
      expect(() => invoke(channel, foreign)).toThrow('Untrusted sender');
      expect(() => invoke(channel, {})).toThrow('Untrusted sender');
    }
    expect(s.update.status).not.toHaveBeenCalled();
    expect(s.update.runStartup).not.toHaveBeenCalled();
    expect(s.update.install).not.toHaveBeenCalled();
    expect(s.update.check).not.toHaveBeenCalled();
    expect(await invoke(CHANNELS.updateStatus, trusted)).toMatchObject({ startup: 'done' });
    expect(await invoke(CHANNELS.updateStartup, trusted)).toMatchObject({ startup: 'done' });
    expect(await invoke(CHANNELS.updateInstall, trusted)).toEqual(ok);
    expect(s.update.install).toHaveBeenCalledWith();
    expect(await invoke(CHANNELS.updateCheck, trusted)).toMatchObject({ startup: 'done' });
    expect(s.update.check).toHaveBeenCalledTimes(1);
  });

  it('strips the event: modules only get the arguments', async () => {
    await invoke(CHANNELS.authSignIn, trusted, 'a@b.c', 'pw');
    expect(s.auth.signIn).toHaveBeenCalledWith('a@b.c', 'pw');
    await invoke(CHANNELS.authQuickVerify, trusted, 'acct', 'chal', '123456');
    expect(s.auth.quickVerify).toHaveBeenCalledWith('acct', 'chal', '123456');
    await invoke(CHANNELS.apiCall, trusted, 'me', []);
    expect(s.api.call).toHaveBeenCalledWith('me', []);
  });

  it('answers INVALID_REQUEST for arguments of the wrong type', async () => {
    const bad = [
      [CHANNELS.authSignIn, 1, 'pw'],
      [CHANNELS.authSignIn, 'a@b.c'],
      [CHANNELS.authSignUp, {}, {}],
      [CHANNELS.authResetPassword, null],
      [CHANNELS.authStartDesktopCode, 'fr'],
      [CHANNELS.authVerifyDesktopCode, 'x', 123456],
      [CHANNELS.authQuickStart, 'acct', 'xx'],
      [CHANNELS.authQuickVerify, 'a', 'b', ['1']],
      [CHANNELS.authForget, undefined],
      [CHANNELS.settingsSetIdleMinutes, '30'],
      [CHANNELS.mediaImage, 5],
      [CHANNELS.mediaImage, ''],
      [CHANNELS.mediaImage, 'x'.repeat(5000)],
      [CHANNELS.mediaFile, { href: 'https://s/' }],
      [CHANNELS.mediaFile],
      [CHANNELS.authSignIn, 'x'.repeat(5000), 'pw'],
      [CHANNELS.mediaChoose, 'preview'],
      [CHANNELS.mediaChoose, '/etc/passwd'],
      [CHANNELS.mediaFromBytes, 'photo', 'JFIF'],
      [CHANNELS.mediaFromBytes, 'photo', [1, 2]],
      [CHANNELS.mediaFromBytes, 'avatar', new Uint8Array(2)],
      [CHANNELS.mediaUpload, 'tok', 'staff_photo'],
      [CHANNELS.mediaUpload, 'tok', 'sneaky', 'manager'],
      [CHANNELS.mediaUpload, 'tok', 'staff_photo', 'admin'],
      [CHANNELS.mediaUpload, 5, 'staff_photo', 'manager'],
      [CHANNELS.mapTile, '3', 0, 0],
      [CHANNELS.mapTile, 3, 0],
      [CHANNELS.mapTile, 3, null, 0],
    ] as const;
    for (const [channel, ...args] of bad) {
      expect(await invoke(channel, trusted, ...args)).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(s.auth.signIn).not.toHaveBeenCalled();
    expect(s.auth.forget).not.toHaveBeenCalled();
    expect(s.settings.setIdleMinutes).not.toHaveBeenCalled();
    expect(s.media.image).not.toHaveBeenCalled();
    expect(s.media.file).not.toHaveBeenCalled();
  });

  it('idle channels', async () => {
    expect(await invoke(CHANNELS.settingsIdleMinutes, trusted)).toEqual({ ok: true, data: 15 });
    expect(await invoke(CHANNELS.idleStay, trusted)).toEqual({ ok: true, data: null });
    expect(s.auth.stay).toHaveBeenCalledTimes(1);
    await invoke(CHANNELS.activityPing, trusted);
    expect(s.auth.touch).toHaveBeenCalledTimes(1);
  });

  it('passes a link on to the media service, and nothing but the link', async () => {
    const url = 'https://abc.supabase.co/storage/v1/object/sign/a/b.jpg?token=' + 't'.repeat(1500);
    expect(await invoke(CHANNELS.mediaImage, trusted, url)).toEqual({ ok: true, data: 'data:image/png;base64,AA' });
    expect(s.media.image).toHaveBeenCalledWith(url);
    await invoke(CHANNELS.mediaFile, trusted, url, 'extra');
    expect(s.media.file).toHaveBeenCalledWith(url);
  });

  it('passes a tile request on with its three numbers only', async () => {
    expect(await invoke(CHANNELS.mapTile, trusted, 16, 39172, 26345, 'extra')).toEqual({ ok: true, data: 'data:image/png;base64,AA' });
    expect(s.tiles.tile).toHaveBeenCalledWith(16, 39172, 26345);
  });

  it('passes the file calls on with their arguments only', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await invoke(CHANNELS.mediaChoose, trusted, 'certificate', 'extra');
    expect(s.media.choose).toHaveBeenCalledWith('certificate');
    await invoke(CHANNELS.mediaFromBytes, trusted, 'preview', bytes);
    expect(s.media.fromBytes).toHaveBeenCalledWith('preview', bytes);
    expect(await invoke(CHANNELS.mediaUpload, trusted, 'tok', 'branch_gallery', 'manager')).toEqual({ ok: true, data: { media_id: 'm1' } });
    expect(s.media.upload).toHaveBeenCalledWith('tok', 'branch_gallery', 'manager');
    expect(await invoke(CHANNELS.mediaDiscard, trusted, 'tok')).toEqual(ok);
    expect(s.media.discard).toHaveBeenCalledWith('tok');
    await invoke(CHANNELS.mediaDiscard, trusted, 7);
    expect(s.media.discard).toHaveBeenCalledTimes(1);
  });

  it('lets the new staff roles through the upload role check and refuses an unknown one', async () => {
    for (const role of ['vice_manager', 'chain_admin']) {
      expect(await invoke(CHANNELS.mediaUpload, trusted, 'tok', 'staff_photo', role)).toEqual({ ok: true, data: { media_id: 'm1' } });
      expect(s.media.upload).toHaveBeenLastCalledWith('tok', 'staff_photo', role);
    }
    s.media.upload.mockClear();
    expect(await invoke(CHANNELS.mediaUpload, trusted, 'tok', 'staff_photo', 'admin')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(s.media.upload).not.toHaveBeenCalled();
  });

  it('answers the unread count from the inbox service', async () => {
    expect(await invoke(CHANNELS.inboxUnreadCount, trusted)).toEqual({ ok: true, data: 3 });
  });
});
