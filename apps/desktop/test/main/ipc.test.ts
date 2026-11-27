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
    remembered: vi.fn(async () => ok),
    quickStart: vi.fn(async () => ok),
    quickVerify: vi.fn(async () => ok),
    forget: vi.fn(async () => ok),
    signOut: vi.fn(async () => ok),
    signInStart: vi.fn(async () => ok),
    signInVerify: vi.fn(async () => ok),
    deskOpen: vi.fn(async () => ok),
    deskStatus: vi.fn(async () => ok),
    deskWithdraw: vi.fn(async () => ok),
    pinSignIn: vi.fn(async () => ok),
    setPin: vi.fn(async () => ok),
    changePin: vi.fn(async () => ok),
    chooseBranch: vi.fn(async () => ok),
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
      .filter((c) => !c.startsWith('desktop:window:') && c !== CHANNELS.authSessionEnded && c !== CHANNELS.idleWarning && c !== CHANNELS.inboxOpen && c !== CHANNELS.updateChanged && c !== CHANNELS.branchEnded)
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
    await invoke(CHANNELS.authQuickVerify, trusted, 'acct', 'chal', '123456');
    expect(s.auth.quickVerify).toHaveBeenCalledWith('acct', 'chal', '123456');
    await invoke(CHANNELS.apiCall, trusted, 'me', []);
    expect(s.api.call).toHaveBeenCalledWith('me', []);
  });

  it('answers INVALID_REQUEST for arguments of the wrong type', async () => {
    const bad = [
      [CHANNELS.authQuickStart, 'acct', 'xx'],
      [CHANNELS.authQuickVerify, 'a', 'b', ['1']],
      [CHANNELS.authForget, undefined],
      [CHANNELS.settingsSetIdleMinutes, '30'],
      [CHANNELS.mediaImage, 5],
      [CHANNELS.mediaImage, ''],
      [CHANNELS.mediaImage, 'x'.repeat(5000)],
      [CHANNELS.mediaFile, { href: 'https://s/' }],
      [CHANNELS.mediaFile],
      [CHANNELS.authQuickStart, 'x'.repeat(5000), 'he'],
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
    expect(s.auth.quickStart).not.toHaveBeenCalled();
    expect(s.auth.forget).not.toHaveBeenCalled();
    expect(s.settings.setIdleMinutes).not.toHaveBeenCalled();
    expect(s.media.image).not.toHaveBeenCalled();
    expect(s.media.file).not.toHaveBeenCalled();
  });

  it('the_removed_auth_channels_are_not_handled', () => {
    const removed = ['signIn', 'signUp', 'resetPassword', 'startDesktopCode', 'verifyDesktopCode'].map((n) => `desktop:auth:${n}`);
    expect(removed.filter((c) => handlers.has(c))).toEqual([]);
    expect(removed.filter((c) => (Object.values(CHANNELS) as string[]).includes(c))).toEqual([]);
  });

  const NEW_AUTH_CHANNELS = [
    CHANNELS.authSignInStart,
    CHANNELS.authSignInVerify,
    CHANNELS.authDeskOpen,
    CHANNELS.authDeskStatus,
    CHANNELS.authDeskWithdraw,
    CHANNELS.authPinSignIn,
    CHANNELS.authSetPin,
    CHANNELS.authChangePin,
  ];
  const PHONE = '+972509700001';
  const GUID = '3f2b8c1e-5d4a-4b7e-9c10-2a6f8d3e1b05';
  const newAuthMocks = (): Array<ReturnType<typeof vi.fn>> => [
    s.auth.signInStart, s.auth.signInVerify, s.auth.deskOpen, s.auth.deskStatus,
    s.auth.deskWithdraw, s.auth.pinSignIn, s.auth.setPin, s.auth.changePin,
  ];

  it('every_new_auth_channel_refuses_a_foreign_sender', () => {
    for (const channel of NEW_AUTH_CHANNELS) {
      expect(handlers.has(channel)).toBe(true);
      expect(() => invoke(channel, foreign, PHONE, 'he', GUID, '8642')).toThrow('Untrusted sender');
      expect(() => invoke(channel, { senderFrame: null })).toThrow('Untrusted sender');
      expect(() => invoke(channel, {})).toThrow('Untrusted sender');
    }
    for (const fn of newAuthMocks()) expect(fn).not.toHaveBeenCalled();
  });

  it('pin_channels_accept_exactly_four_digits', async () => {
    const calls: Array<[string, (pin: unknown) => unknown[]]> = [
      [CHANNELS.authPinSignIn, (pin) => ['acct', pin]],
      [CHANNELS.authSetPin, (pin) => [pin]],
      [CHANNELS.authChangePin, (pin) => [pin, '9731']],
      [CHANNELS.authChangePin, (pin) => ['9731', pin]],
    ];
    for (const [channel, args] of calls) {
      for (const badPin of ['864', '86421', '86a2', 8642, null]) {
        expect(await invoke(channel, trusted, ...args(badPin))).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
      }
    }
    expect([s.auth.pinSignIn, s.auth.setPin, s.auth.changePin].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    await invoke(CHANNELS.authPinSignIn, trusted, 'acct', '8642');
    expect(s.auth.pinSignIn).toHaveBeenCalledWith('acct', '8642');
    await invoke(CHANNELS.authSetPin, trusted, '8642');
    expect(s.auth.setPin).toHaveBeenCalledWith('8642');
    await invoke(CHANNELS.authChangePin, trusted, '9731', '8642');
    expect(s.auth.changePin).toHaveBeenCalledWith('9731', '8642');
    expect(await invoke(CHANNELS.authPinSignIn, trusted, '', '8642')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
  });

  it('a_malformed_pin_is_refused_without_echoing_it', async () => {
    for (const [channel, args] of [
      [CHANNELS.authPinSignIn, ['acct', '86a2']],
      [CHANNELS.authSetPin, ['86a2']],
      [CHANNELS.authChangePin, ['86a2', '9731']],
      [CHANNELS.authChangePin, ['9731', '86a2']],
    ] as const) {
      const result = await invoke(channel, trusted, ...args);
      expect(JSON.stringify(result).includes('86a2')).toBe(false);
      expect(JSON.stringify(result).includes('9731')).toBe(false);
    }
  });

  it('sign_in_verify_needs_a_guid_and_six_digits', async () => {
    for (const args of [['not-a-guid', '483920'], [GUID, '48392'], [GUID, '4839201'], [GUID, '48392a'], [GUID, 483920], [5, '483920'], [GUID]]) {
      expect(await invoke(CHANNELS.authSignInVerify, trusted, ...args)).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(s.auth.signInVerify).not.toHaveBeenCalled();
    expect(await invoke(CHANNELS.authSignInVerify, trusted, GUID, '483920', 'extra')).toEqual(ok);
    expect(s.auth.signInVerify).toHaveBeenCalledWith(GUID, '483920');
  });

  it('sign_in_start_needs_an_e164_number_and_a_locale', async () => {
    for (const args of [['0509700001', 'he'], ['+0509700001', 'he'], ['+97250', 'he'], ['+972509700001x', 'en'], [PHONE, 'fr'], [PHONE], [5, 'he'], [null, 'en']]) {
      expect(await invoke(CHANNELS.authSignInStart, trusted, ...args)).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(await invoke(CHANNELS.authDeskOpen, trusted, '0509700001')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await invoke(CHANNELS.authDeskOpen, trusted, undefined)).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(s.auth.signInStart).not.toHaveBeenCalled();
    expect(s.auth.deskOpen).not.toHaveBeenCalled();
    await invoke(CHANNELS.authSignInStart, trusted, PHONE, 'he', 'extra');
    expect(s.auth.signInStart).toHaveBeenCalledWith(PHONE, 'he');
    await invoke(CHANNELS.authDeskOpen, trusted, PHONE, 'extra');
    expect(s.auth.deskOpen).toHaveBeenCalledWith(PHONE);
  });

  it('desk status and withdraw take no arguments', async () => {
    await invoke(CHANNELS.authDeskStatus, trusted, 'extra');
    expect(s.auth.deskStatus).toHaveBeenCalledWith();
    await invoke(CHANNELS.authDeskWithdraw, trusted, 'extra');
    expect(s.auth.deskWithdraw).toHaveBeenCalledWith();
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
    // Not kept unless the caller said exactly `true`; the screen never passes an id or a path to the cache.
    expect(s.media.image).toHaveBeenCalledWith(url, false);
    await invoke(CHANNELS.mediaFile, trusted, url, 'extra');
    expect(s.media.file).toHaveBeenCalledWith(url);
  });

  it('keeps a picture only when the screen passes exactly true', async () => {
    const url = 'https://abc.supabase.co/storage/v1/object/sign/media/a/b.jpg?token=t';
    await invoke(CHANNELS.mediaImage, trusted, url, true, '../escape');
    expect(s.media.image).toHaveBeenLastCalledWith(url, true);
    for (const keep of ['true', 1, {}, null, undefined]) {
      await invoke(CHANNELS.mediaImage, trusted, url, keep);
      expect(s.media.image).toHaveBeenLastCalledWith(url, false);
    }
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

  it('answers the Activity count from the inbox service, for the acting role when one is named', async () => {
    expect(await invoke(CHANNELS.inboxUnreadCount, trusted)).toEqual({ ok: true, data: 3 });
    expect(s.inbox.unreadCount).toHaveBeenLastCalledWith(undefined);
    expect(await invoke(CHANNELS.inboxUnreadCount, trusted, 'manager')).toEqual({ ok: true, data: 3 });
    expect(s.inbox.unreadCount).toHaveBeenLastCalledWith('manager');
    s.inbox.unreadCount.mockClear();
    expect(await invoke(CHANNELS.inboxUnreadCount, trusted, 'admin')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(s.inbox.unreadCount).not.toHaveBeenCalled();
  });

  it('branch.choose reaches auth.chooseBranch', async () => {
    expect(await invoke(CHANNELS.branchChoose, trusted, 'branch-b')).toEqual(ok);
    expect(s.auth.chooseBranch).toHaveBeenCalledWith('branch-b');
    for (const bad of [undefined, 5, '', 'x'.repeat(5000), { id: 'b' }]) {
      expect(await invoke(CHANNELS.branchChoose, trusted, bad)).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(s.auth.chooseBranch).toHaveBeenCalledTimes(1);
  });

  it('branchEnded is forwarded to the window', () => {
    // main sends it to the window (index.ts, like sessionEnded); nobody can invoke it, so it has no handler here.
    expect(CHANNELS.branchEnded).toBe('desktop:branch:ended');
    expect(handlers.has(CHANNELS.branchEnded)).toBe(false);
    expect(handlers.has(CHANNELS.branchChoose)).toBe(true);
  });
});
