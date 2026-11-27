// @vitest-environment jsdom
import { powersOf } from '../powers';
import type { BranchInfo, MediaRef } from '@omni/api-contract';
import L from 'leaflet';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { BranchDialogs, type BranchAction } from '../../../src/renderer/branch/BranchDialogs';
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { en } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, expectNotStarred, expectStarred, labelText, click, flush, render, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
});
afterEach(() => cleanup());

const ref = (id: string): MediaRef => ({
  media_id: id,
  url: `https://x.test/${id}`,
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type: 'image/jpeg',
  byte_size: 10,
});

const baseInfo = {
  branch_id: 'b1',
  name_he: 'ג',
  name_en: 'G',
  address_he: 'כתובת',
  address_en: 'Address',
  location: null,
  map_links: null,
  phones: { customer_service: null, whatsapp: { e164: '+97235550101' } },
  whatsapp_url: 'https://wa.me/97235550101',
  background: null,
  gallery: [],
  hours: { timezone: 'Asia/Jerusalem', days: [] },
  version: 7,
  media_complete: true,
} as unknown as BranchInfo;
const infoWith = (over: Partial<BranchInfo>): BranchInfo => ({ ...baseInfo, ...over }) as BranchInfo;

const chosen = {
  file: { token: 'tok-1', contentType: 'image/jpeg', byteSize: 10, thumbDataUrl: 'data:image/jpeg;base64,AA' },
  preview: null,
  pdf: null,
};
const pinned = { lat: 32.0718, lng: 34.7867 };

function mount(action: BranchAction, info: BranchInfo, handlers: Record<string, Handler> = {}) {
  const call = installApi(handlers);
  const w = window as unknown as { desktop: Record<string, unknown> };
  const media = {
    image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })),
    choose: vi.fn(async () => ({ ok: true, data: chosen })),
    fromBytes: vi.fn(async () => ({ ok: true, data: chosen })),
    upload: vi.fn(async () => ({ ok: true, data: { media_id: 'media-9' } })),
    discard: vi.fn(async () => {}),
  };
  const map = { tile: vi.fn(async () => ({ ok: true, data: 'data:image/png;base64,AA' })) };
  w.desktop.media = media;
  w.desktop.map = map;
  const reload = { branch: vi.fn(), team: vi.fn(), card: vi.fn() };
  const close = vi.fn();
  const host = render(
    <Providers me={en}>
      <BranchDialogs action={action} branchId="b1" role="manager" staff={powersOf("manager")} info={info} card={null} reload={reload} close={close} />
    </Providers>,
  );
  return { host, call, media, map, reload, close };
}

const input = (host: ParentNode, label: string): HTMLInputElement => {
  const l = [...host.querySelectorAll('label')].find((x) => labelText(x) === label);
  if (!l) throw new Error(`no field ${label}`);
  return host.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`)!;
};
const saveButton = (host: ParentNode) => buttonByText(host, 'Save')!;
const callsOf = (call: ReturnType<typeof installApi>, method: string) => call.mock.calls.filter((c) => c[0] === method);

const PLACE = 'https://www.google.com/maps/place/Gym/@32.0001,34.0001,17z/data=!4m2!3d32.0718!4d34.7867';

const PLACE_WITH_CID =
  "https://www.google.com/maps/place/Gold's+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374!16s%2Fg%2F11xf_m5btf";

describe('Save icon', () => {
  it.each([
    ['editLocation', baseInfo],
    ['editGallery', infoWith({ gallery: [ref('g1')] })],
    ['editInfo', baseInfo],
  ] as const)('the %s dialog Save holds the floppy disk', async (kind, info) => {
    const { host } = mount({ kind } as BranchAction, info);
    await flush();
    expect(saveButton(host).querySelector('[data-icon="floppy-disk"]')).not.toBeNull();
  });
});

describe('location dialog', () => {
  it('pasting a link moves the pin and enables Save', async () => {
    const { host } = mount({ kind: 'editLocation' }, baseInfo);
    await flush();
    expect(saveButton(host).disabled).toBe(true);
    await typeInto(input(host, 'Paste a Google Maps link'), PLACE);
    await flush();
    expect(input(host, 'Latitude').value).toBe('32.0718');
    expect(input(host, 'Longitude').value).toBe('34.7867');
    expect(saveButton(host).disabled).toBe(false);
    expect(host.textContent).not.toContain('Short links cannot be read');
  });

  it('stars latitude and longitude, not the paste field', async () => {
    const { host } = mount({ kind: 'editLocation' }, baseInfo);
    await flush();
    expectStarred(input(host, 'Latitude'));
    expectStarred(input(host, 'Longitude'));
    expectNotStarred(input(host, 'Paste a Google Maps link'));
  });

  it('a short link shows the hint', async () => {
    const { host } = mount({ kind: 'editLocation' }, baseInfo);
    await flush();
    await typeInto(input(host, 'Paste a Google Maps link'), 'https://maps.app.goo.gl/abc');
    await flush();
    expect(host.textContent).toContain('Short links cannot be read');
    expect(saveButton(host).disabled).toBe(true);
    await typeInto(input(host, 'Paste a Google Maps link'), 'nothing here');
    await flush();
    expect(host.textContent).toContain('No location found in this text');
  });

  it('a map click sets the coordinates', async () => {
    const { host, map } = mount({ kind: 'editLocation' }, baseInfo);
    await flush();
    expect(input(host, 'Latitude').value).toBe('');
    const stage = host.querySelector<HTMLElement>('[data-testid="map-picker"]')!;
    expect(stage).not.toBeNull();
    await act(async () => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }));
    });
    await flush();
    const lat = Number(input(host, 'Latitude').value);
    const lng = Number(input(host, 'Longitude').value);
    expect(Number.isFinite(lat) && input(host, 'Latitude').value !== '').toBe(true);
    expect(Math.abs(lat - 32.0717)).toBeLessThan(0.05);
    expect(Math.abs(lng - 34.7865)).toBeLessThan(0.05);
    expect(saveButton(host).disabled).toBe(false);
    // The tiles come through the bridge, never from the network.
    expect(map.tile).toHaveBeenCalled();
    expect(host.textContent).toContain('© OpenStreetMap contributors');
  });

  it('the map is re-measured once the dialog has a size', async () => {
    const observers: Array<{ cb: () => void; target: Element | null }> = [];
    class FakeResizeObserver {
      target: Element | null = null;
      constructor(public cb: () => void) {
        observers.push(this);
      }
      observe(el: Element) {
        this.target = el;
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const resize = vi.spyOn(L.Map.prototype, 'invalidateSize');
    try {
      const { host } = mount({ kind: 'editLocation' }, baseInfo);
      await flush();
      const stage = host.querySelector<HTMLElement>('[data-testid="map-picker"]')!;
      const mine = observers.filter((o) => o.target === stage);
      expect(mine.length).toBeGreaterThan(0);
      resize.mockClear();
      await act(async () => {
        mine.forEach((o) => o.cb());
      });
      expect(resize).toHaveBeenCalled();
    } finally {
      resize.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('a pasted place link sends google_place_id', async () => {
    const saved = infoWith({ location: pinned } as Partial<BranchInfo>);
    const { host, call } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => saved });
    await flush();
    await typeInto(input(host, 'Paste a Google Maps link'), PLACE_WITH_CID);
    await flush();
    const check = host.querySelector<HTMLAnchorElement>('a.be-check')!;
    expect(check.getAttribute('href')).toBe('https://maps.google.com/?cid=12055265098142397743');
    await click(saveButton(host));
    await flush();
    expect(callsOf(call, 'saveBranchLocation')[0]![2]).toEqual({
      location: { lat: 32.070745, lng: 34.785237, google_place_id: 'cid:12055265098142397743' },
      expected_version: 7,
    });
  });

  it('a map click after a place paste clears google_place_id', async () => {
    const saved = infoWith({ location: pinned } as Partial<BranchInfo>);
    const { host, call } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => saved });
    await flush();
    await typeInto(input(host, 'Paste a Google Maps link'), PLACE_WITH_CID);
    await flush();
    const stage = host.querySelector<HTMLElement>('[data-testid="map-picker"]')!;
    await act(async () => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }));
    });
    await flush();
    expect(host.querySelector<HTMLAnchorElement>('a.be-check')!.getAttribute('href')).toContain('/maps/search/');
    await click(saveButton(host));
    await flush();
    const body = callsOf(call, 'saveBranchLocation')[0]![2] as { location: Record<string, unknown> };
    expect(body.location).not.toHaveProperty('google_place_id');
  });

  it('saving without an edit keeps the stored google_place_id; a map click still clears it', async () => {
    const stored = infoWith({ location: { ...pinned, google_place_id: 'cid:1' } } as Partial<BranchInfo>);
    const first = mount({ kind: 'editLocation' }, stored, { saveBranchLocation: () => stored });
    await flush();
    await click(saveButton(first.host));
    await flush();
    expect(callsOf(first.call, 'saveBranchLocation')[0]![2]).toMatchObject({
      location: { lat: 32.0718, lng: 34.7867, google_place_id: 'cid:1' },
    });
    const second = mount({ kind: 'editLocation' }, stored, { saveBranchLocation: () => stored });
    await flush();
    const stage = second.host.querySelector<HTMLElement>('[data-testid="map-picker"]')!;
    await act(async () => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }));
    });
    await flush();
    await click(saveButton(second.host));
    await flush();
    expect((callsOf(second.call, 'saveBranchLocation')[0]![2] as { location: object }).location).not.toHaveProperty('google_place_id');
  });

  it('typing coordinates or pasting a link without a place clears google_place_id', async () => {
    const saved = infoWith({ location: pinned } as Partial<BranchInfo>);
    const { host, call } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => saved });
    await flush();
    await typeInto(input(host, 'Paste a Google Maps link'), PLACE_WITH_CID);
    await typeInto(input(host, 'Latitude'), '32.0718');
    await flush();
    await click(saveButton(host));
    await flush();
    expect((callsOf(call, 'saveBranchLocation')[0]![2] as { location: object }).location).not.toHaveProperty('google_place_id');
  });

  it('Save sends lat, lng and expected_version', async () => {
    const saved = infoWith({ location: pinned } as Partial<BranchInfo>);
    const { host, call, reload, close } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => saved });
    await flush();
    await typeInto(input(host, 'Latitude'), '32.0718');
    await typeInto(input(host, 'Longitude'), '34.7867');
    await click(saveButton(host));
    await flush();
    const writes = callsOf(call, 'saveBranchLocation');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual([
      'saveBranchLocation',
      'b1',
      { location: pinned, expected_version: 7 },
      'manager',
      { idempotencyKey: expect.any(String) },
    ]);
    expect(reload.branch).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('a press while the write is pending sends nothing more', async () => {
    let release: (v: unknown) => void = () => {};
    const { host, call } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => new Promise((r) => (release = r)) });
    await typeInto(input(host, 'Latitude'), '32.0718');
    await typeInto(input(host, 'Longitude'), '34.7867');
    await click(saveButton(host));
    await click(saveButton(host));
    expect(callsOf(call, 'saveBranchLocation')).toHaveLength(1);
    release(baseInfo);
  });

  it('Remove pin sends null', async () => {
    const { host, call, close } = mount({ kind: 'editLocation' }, infoWith({ location: pinned } as Partial<BranchInfo>), {
      saveBranchLocation: () => baseInfo,
    });
    await flush();
    expect(input(host, 'Latitude').value).toBe('32.0718');
    await click(buttonByText(host, 'Remove pin'));
    expect(callsOf(call, 'saveBranchLocation')).toHaveLength(0);
    const confirm = host.querySelector('dialog[aria-label="Remove Pin"]')!;
    await click(buttonByText(confirm, 'Remove pin'));
    await flush();
    expect(callsOf(call, 'saveBranchLocation')[0]).toEqual([
      'saveBranchLocation',
      'b1',
      { location: null, expected_version: 7 },
      'manager',
      { idempotencyKey: expect.any(String) },
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('a VERSION_CONFLICT reloads the page and keeps the typed values', async () => {
    const conflict = { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [], currentVersion: 8 } };
    const { host, reload, close } = mount({ kind: 'editLocation' }, baseInfo, { saveBranchLocation: () => conflict });
    await typeInto(input(host, 'Latitude'), '32.5');
    await typeInto(input(host, 'Longitude'), '34.5');
    await click(saveButton(host));
    await flush();
    expect(reload.branch).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(input(host, 'Latitude').value).toBe('32.5');
  });
});

describe('gallery dialog', () => {
  const eight = Array.from({ length: 8 }, (_, i) => ref(`g${i + 1}`));

  it('gallery refuses a ninth picture', async () => {
    const { host, media } = mount({ kind: 'editGallery' }, infoWith({ gallery: eight }));
    await flush();
    expect(host.textContent).toContain('The gallery holds up to 8 photos.');
    expect(buttonByText(host, 'Choose file')).toBeNull();
    expect(media.choose).not.toHaveBeenCalled();
  });

  it('fills up to eight, then says it is full', async () => {
    const { host } = mount({ kind: 'editGallery' }, infoWith({ gallery: eight.slice(0, 7) }));
    await flush();
    expect(host.textContent).not.toContain('The gallery holds up to 8 photos.');
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(host.textContent).toContain('The gallery holds up to 8 photos.');
    expect(buttonByText(host, 'Choose file')).toBeNull();
  });

  it('Save uploads what was added, then sends the whole ordered list', async () => {
    const { host, call, media, close } = mount({ kind: 'editGallery' }, infoWith({ gallery: [ref('g1'), ref('g2')] }), {
      saveBranchGallery: () => baseInfo,
    });
    await flush();
    expect(saveButton(host).disabled).toBe(true);
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(media.upload).not.toHaveBeenCalled();
    // Move the new picture to the front.
    await click(host.querySelector('[data-testid="gallery-earlier-new-0"]'));
    await click(host.querySelector('[data-testid="gallery-earlier-new-0"]'));
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledWith('tok-1', 'branch_gallery', 'manager');
    const [write] = callsOf(call, 'saveBranchGallery');
    expect(write).toEqual(['saveBranchGallery', 'b1', { media_ids: ['media-9', 'g1', 'g2'], expected_version: 7 }, 'manager', { idempotencyKey: expect.any(String) }]);
    expect(media.upload.mock.invocationCallOrder[0]!).toBeLessThan(call.mock.invocationCallOrder[call.mock.calls.indexOf(write!)]!);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('removing a picture and saving sends the shorter list', async () => {
    const { host, call } = mount({ kind: 'editGallery' }, infoWith({ gallery: [ref('g1'), ref('g2')] }), { saveBranchGallery: () => baseInfo });
    await flush();
    await click(host.querySelector('[data-testid="gallery-remove-g1"]'));
    await click(saveButton(host));
    await flush();
    expect(callsOf(call, 'saveBranchGallery')[0]![2]).toEqual({ media_ids: ['g2'], expected_version: 7 });
  });

  it('gallery: a network retry uploads nothing again and sends the same body and key', async () => {
    let n = 0;
    const { host, call, media, close } = mount({ kind: 'editGallery' }, infoWith({ gallery: [ref('g1')] }), {
      saveBranchGallery: () => (n++ === 0 ? { ok: false, network: true } : baseInfo),
    });
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    await click(saveButton(host));
    await flush();
    expect(close).not.toHaveBeenCalled();
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledTimes(1);
    const sent = callsOf(call, 'saveBranchGallery');
    expect(sent).toHaveLength(2);
    expect(sent[0]![2]).toEqual({ media_ids: ['g1', 'media-9'], expected_version: 7 });
    expect(sent[1]![2]).toEqual(sent[0]![2]);
    expect(sent[1]![4]).toEqual(sent[0]![4]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('gallery: when the second of two new pictures fails to upload, the retry uploads only that one', async () => {
    const { host, call, media, close } = mount({ kind: 'editGallery' }, infoWith({ gallery: [ref('g1')] }), { saveBranchGallery: () => baseInfo });
    media.upload
      .mockResolvedValueOnce({ ok: true, data: { media_id: 'media-A' } })
      .mockResolvedValueOnce({ ok: false, problem: { status: 502, code: 'UPLOAD_FAILED', fieldErrors: [] } } as never)
      .mockResolvedValueOnce({ ok: true, data: { media_id: 'media-B' } });
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledTimes(2);
    expect(callsOf(call, 'saveBranchGallery')).toHaveLength(0);
    expect(host.textContent).toContain('We could not upload the file');
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledTimes(3);
    expect(callsOf(call, 'saveBranchGallery')[0]![2]).toEqual({ media_ids: ['g1', 'media-A', 'media-B'], expected_version: 7 });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('branch info dialog', () => {
  it('info: a network retry reuses the uploaded background id and the same idempotency key', async () => {
    let n = 0;
    const { host, call, media, close } = mount({ kind: 'editInfo' }, baseInfo, {
      saveBranchInfo: () => (n++ === 0 ? { ok: false, network: true } : baseInfo),
    });
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    await click(saveButton(host));
    await flush();
    expect(close).not.toHaveBeenCalled();
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledTimes(1);
    const sent = callsOf(call, 'saveBranchInfo');
    expect(sent).toHaveLength(2);
    expect((sent[0]![2] as Record<string, unknown>).background_media_id).toBe('media-9');
    expect(sent[1]![2]).toEqual(sent[0]![2]);
    expect(sent[1]![4]).toEqual(sent[0]![4]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('info Save uploads the background first', async () => {
    const { host, call, media, close, reload } = mount({ kind: 'editInfo' }, baseInfo, { saveBranchInfo: () => baseInfo });
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(media.upload).not.toHaveBeenCalled();
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledWith('tok-1', 'branch_background', 'manager');
    const writes = callsOf(call, 'saveBranchInfo');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual([
      'saveBranchInfo',
      'b1',
      {
        address_he: 'כתובת',
        address_en: 'Address',
        customer_service_phone_e164: null,
        whatsapp_phone_e164: '+97235550101',
        background_media_id: 'media-9',
        expected_version: 7,
      },
      'manager',
      { idempotencyKey: expect.any(String) },
    ]);
    expect(media.upload.mock.invocationCallOrder[0]!).toBeLessThan(call.mock.invocationCallOrder[call.mock.calls.indexOf(writes[0]!)]!);
    expect(reload.branch).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows two phone fields, WhatsApp first, and no reception field (D411)', async () => {
    const { host } = mount({ kind: 'editInfo' }, baseInfo, { saveBranchInfo: () => baseInfo });
    await flush();
    const labels = [...host.querySelectorAll('input[type="tel"]')].map(
      (el) => labelText([...host.querySelectorAll('label')].find((l) => l.htmlFor === el.id)!),
    );
    expect(labels).toEqual(['WhatsApp number', 'Customer service phone']);
  });

  it('stars the address and WhatsApp fields, not customer service or the background', async () => {
    const { host } = mount({ kind: 'editInfo' }, baseInfo, { saveBranchInfo: () => baseInfo });
    await flush();
    expectStarred(input(host, 'WhatsApp number'));
    expectNotStarred(input(host, 'Customer service phone'));
    const texts = [...host.querySelectorAll('label')].filter((l) => l.querySelector('.field-required')).length;
    expect(texts).toBe(3);
    expect(host.querySelector('.filedrop-label .field-required')).toBeNull();
  });

  it('without a new background the field is left out, and typed phones become E.164', async () => {
    const { host, call, media } = mount({ kind: 'editInfo' }, baseInfo, { saveBranchInfo: () => baseInfo });
    await flush();
    await typeInto(input(host, 'WhatsApp number'), '03-555-0102');
    await click(saveButton(host));
    await flush();
    expect(media.upload).not.toHaveBeenCalled();
    const body = callsOf(call, 'saveBranchInfo')[0]![2] as Record<string, unknown>;
    expect(body).not.toHaveProperty('background_media_id');
    expect(body.whatsapp_phone_e164).toBe('+97235550102');
    expect(body).not.toHaveProperty('reception_phone_e164');
  });

  it('a failed upload sends no save and can be retried', async () => {
    const { host, call, media } = mount({ kind: 'editInfo' }, baseInfo, { saveBranchInfo: () => baseInfo });
    media.upload.mockResolvedValueOnce({ ok: false, problem: { status: 502, code: 'UPLOAD_FAILED', fieldErrors: [] } } as never);
    await flush();
    await click(buttonByText(host, 'Choose file'));
    await flush();
    await click(saveButton(host));
    await flush();
    expect(callsOf(call, 'saveBranchInfo')).toHaveLength(0);
    expect(host.textContent).toContain('We could not upload the file');
    await click(saveButton(host));
    await flush();
    expect(callsOf(call, 'saveBranchInfo')).toHaveLength(1);
  });

  it('an empty address or a bad phone keeps Save off', async () => {
    const { host } = mount({ kind: 'editInfo' }, baseInfo);
    await flush();
    expect(saveButton(host).disabled).toBe(false);
    await typeInto(input(host, 'Address in Hebrew'), '  ');
    expect(saveButton(host).disabled).toBe(true);
    await typeInto(input(host, 'Address in Hebrew'), 'x');
    await typeInto(input(host, 'Customer service phone'), '12');
    expect(saveButton(host).disabled).toBe(true);
  });
});

describe('branch background controls (S28)', () => {
  const stored = () => infoWith({ background: ref('bg') });
  const trash = (host: ParentNode) => host.querySelector<HTMLButtonElement>('button[aria-label="Remove"]');
  const pencil = (host: ParentNode) => host.querySelector<HTMLButtonElement>('button[aria-label="Edit Background Photo"]');
  const open = async (info: BranchInfo, handlers: Record<string, Handler> = { saveBranchInfo: () => baseInfo }) => {
    const m = mount({ kind: 'editInfo' }, info, handlers);
    await flush();
    return m;
  };

  it('a stored background shows a trash and a pencil over it, and no Remove or Choose file button', async () => {
    const { host } = await open(stored());
    expect(trash(host)).not.toBeNull();
    expect(pencil(host)).not.toBeNull();
    expect(trash(host)!.closest('.be-bg')).not.toBeNull();
    expect(buttonByText(host, 'Remove')).toBeNull();
    expect(buttonByText(host, 'Choose file')).toBeNull();
    expect(host.querySelector('[data-icon="trash"]')).not.toBeNull();
    expect(host.querySelector('[data-icon="pencil-simple"]')).not.toBeNull();
  });

  it('with no background the drop area is as before and there are no controls', async () => {
    const { host } = await open(baseInfo);
    expect(trash(host)).toBeNull();
    expect(pencil(host)).toBeNull();
    expect(buttonByText(host, 'Choose file')).not.toBeNull();
    expect(host.querySelector('.filedrop-hint')).not.toBeNull();
  });

  it('the trash sends background_media_id null on Save and uploads nothing', async () => {
    const { host, call, media } = await open(stored());
    await click(trash(host));
    expect(trash(host)).toBeNull();
    expect(buttonByText(host, 'Choose file')).not.toBeNull();
    expect(callsOf(call, 'saveBranchInfo')).toHaveLength(0);
    await click(saveButton(host));
    await flush();
    expect(media.upload).not.toHaveBeenCalled();
    expect((callsOf(call, 'saveBranchInfo')[0]![2] as Record<string, unknown>).background_media_id).toBeNull();
  });

  it('after the trash, focus moves to Choose file in the drop area, not to the page', async () => {
    // jsdom has no showModal, and it will not focus anything inside a dialog that is not open; only this case opens it.
    const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
    const saved = (['showModal', 'close'] as const).map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);
    Object.assign(proto, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
    try {
      const { host } = await open(stored());
      trash(host)!.focus();
      expect(document.activeElement).toBe(trash(host));
      await click(trash(host));
      expect(document.activeElement).toBe(buttonByText(host, 'Choose file'));
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(proto, k, d);
        else delete proto[k];
      }
    }
  });

  it('the pencil opens the file window and the pick replaces the background', async () => {
    const { host, call, media } = await open(stored());
    await click(pencil(host));
    await flush();
    expect(media.choose).toHaveBeenCalledWith('photo');
    expect(host.querySelector('img.be-thumb')!.getAttribute('src')).toBe('data:image/jpeg;base64,AA');
    await click(saveButton(host));
    await flush();
    expect(media.upload).toHaveBeenCalledWith('tok-1', 'branch_background', 'manager');
    expect((callsOf(call, 'saveBranchInfo')[0]![2] as Record<string, unknown>).background_media_id).toBe('media-9');
  });

  it('a file dropped on the picture still replaces it', async () => {
    const { host, media } = await open(stored());
    const zone = host.querySelector('[data-testid="file-drop"]')!;
    expect(zone.querySelector('.be-bg')).not.toBeNull();
    const file = new File([new Uint8Array([1, 2])], 'a.jpg', { type: 'image/jpeg' });
    (file as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer = async () => new Uint8Array([1, 2]).buffer;
    await act(async () => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      (event as unknown as { dataTransfer: unknown }).dataTransfer = { files: [file], types: ['Files'] };
      zone.dispatchEvent(event);
    });
    await flush(6);
    expect(media.fromBytes).toHaveBeenCalledTimes(1);
    expect(host.querySelector('img.be-thumb')!.getAttribute('src')).toBe('data:image/jpeg;base64,AA');
  });

  it('media locked: the picture shows, with no trash or pencil', async () => {
    const { host } = await open(infoWith({ background: ref('bg'), media_complete: false }));
    expect(trash(host)).toBeNull();
    expect(pencil(host)).toBeNull();
    expect(buttonByText(host, 'Choose file')!.disabled).toBe(true);
  });

  it('while saving, the trash and pencil are disabled', async () => {
    const { host, media } = await open(stored());
    await click(pencil(host));
    await flush();
    let release: (v: unknown) => void = () => {};
    media.upload.mockImplementationOnce(() => new Promise((r) => (release = r)) as never);
    await click(saveButton(host));
    expect(trash(host)!.disabled).toBe(true);
    expect(pencil(host)!.disabled).toBe(true);
    release({ ok: true, data: { media_id: 'media-9' } });
    await flush();
  });

  it('in Hebrew the trash comes first (the start, right side) and the pencil second', async () => {
    installApi({ saveBranchInfo: () => baseInfo });
    const w = window as unknown as { desktop: Record<string, unknown> };
    w.desktop.media = { image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })), choose: vi.fn(), fromBytes: vi.fn(), upload: vi.fn(), discard: vi.fn() };
    const host = render(
      <Providers me={{ language: 'he', form_of_address: null }}>
        <BranchDialogs action={{ kind: 'editInfo' }} branchId="b1" role="manager" staff={powersOf('manager')} info={stored()} card={null} reload={{ branch: vi.fn(), team: vi.fn(), card: vi.fn() }} close={vi.fn()} />
      </Providers>,
    );
    await flush();
    expect(document.documentElement.dir).toBe('rtl');
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.be-bg-controls button')];
    expect(buttons.map((b) => b.querySelector('svg')!.getAttribute('data-icon'))).toEqual(['trash', 'pencil-simple']);
  });

});

describe('phone fields in the branch dialog (S16)', () => {
  const saved = (e164: string) => infoWith({ phones: { customer_service: null, whatsapp: { e164 } } } as unknown as Partial<BranchInfo>);

  it('a saved number shows in the national form, and an untouched Save sends no phone change', async () => {
    const { host, call } = mount({ kind: 'editInfo' }, saved('+972501234567'), { saveBranchInfo: () => baseInfo });
    await flush();
    expect(input(host, 'WhatsApp number').value).toBe('050-123-4567');
    await click(saveButton(host));
    await flush();
    const body = callsOf(call, 'saveBranchInfo')[0]![2] as Record<string, unknown>;
    expect(body.whatsapp_phone_e164).toBe('+972501234567');
  });

  it('a saved number of an impossible length shows cut and is still that saved number: Save is on, an address change sends it back, a typed digit makes it invalid', async () => {
    const { host, call } = mount({ kind: 'editInfo' }, saved('+97250123'), { saveBranchInfo: () => baseInfo });
    await flush();
    expect(input(host, 'WhatsApp number').value).toBe('050-123');
    await typeInto(input(host, 'Address in English'), 'Address 2');
    expect(saveButton(host).disabled).toBe(false);
    await click(saveButton(host));
    await flush();
    const body = callsOf(call, 'saveBranchInfo')[0]![2] as Record<string, unknown>;
    expect(body.whatsapp_phone_e164).toBe('+97250123');
  });

  it('a digit typed into a saved number of an impossible length makes it invalid: Save is off and the error shows', async () => {
    const { host, call } = mount({ kind: 'editInfo' }, saved('+97250123'), { saveBranchInfo: () => baseInfo });
    await flush();
    await typeInto(input(host, 'Address in English'), 'Address 2');
    await typeInto(input(host, 'WhatsApp number'), '0501234');
    await act(async () => {
      input(host, 'WhatsApp number').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(saveButton(host).disabled).toBe(true);
    expect(host.textContent).toContain('Enter a valid phone number');
    expect(callsOf(call, 'saveBranchInfo')).toHaveLength(0);
  });
});
