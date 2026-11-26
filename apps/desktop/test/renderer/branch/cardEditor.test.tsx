// @vitest-environment jsdom
import { powersOf } from '../powers';
import type { BranchInfo, Certificate, MediaRef, StaffCard } from '@omni/api-contract';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { BranchDialogs, type BranchAction } from '../../../src/renderer/branch/BranchDialogs';
import { renderPdfPage1 } from '../../../src/renderer/pdf/renderPreview';
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { en } from '../appointments/bookFixtures';
import { installApi } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, expectNotStarred, expectStarred, flush, render, stubMatchMedia, typeInto } from '../helpers';

vi.mock('../../../src/renderer/pdf/renderPreview', async (orig) => ({ ...(await orig<object>()), renderPdfPage1: vi.fn() }));

const ref = (id: string): MediaRef => ({
  media_id: id,
  url: `https://x.test/${id}`,
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type: 'image/jpeg',
  byte_size: 10,
});
const cert = (id: string, position: number): Certificate => ({ id, title: `Cert ${id}`, file: ref(`f-${id}`), preview: ref(`p-${id}`), position, version: 4 });
const card = (over: Partial<StaffCard> = {}): StaffCard =>
  ({
    staff_id: 'S1',
    display_name: 'Dana',
    roles: ['trainer'],
    bio: null,
    photo: null,
    background: null,
    certificates: [],
    social_links: [],
    phone: null,
    phone_visible: false,
    version: 3,
    media_complete: true,
    ...over,
  }) as StaffCard;

const prepared = (token: string, contentType = 'image/jpeg') => ({
  token,
  contentType,
  byteSize: 10,
  thumbDataUrl: contentType === 'application/pdf' ? null : 'data:image/jpeg;base64,AA',
});
const photoChosen = { file: prepared('tok-photo'), preview: null, pdf: null };
const pdfChosen = { file: prepared('tok-pdf', 'application/pdf'), preview: null, pdf: new Uint8Array([37, 80, 68, 70]) };

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Fn = ReturnType<typeof vi.fn<(...a: any[]) => any>>;
let media: Record<'image' | 'file' | 'choose' | 'fromBytes' | 'upload' | 'discard', Fn>;
let call: ReturnType<typeof installApi>;
let reload: { branch: Fn; team: Fn; card: Fn };
let close: Fn;

function install(handlers: Parameters<typeof installApi>[0]) {
  call = installApi(handlers);
  (window as unknown as { desktop: Record<string, unknown> }).desktop.media = media;
}

beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
  media = {
    image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })),
    file: vi.fn(),
    choose: vi.fn(async () => ({ ok: true, data: photoChosen })),
    fromBytes: vi.fn(async () => ({ ok: true, data: { file: prepared('tok-preview'), preview: null, pdf: null } })),
    upload: vi.fn(async (token: string) => ({ ok: true, data: { media_id: `id-${token}` } })),
    discard: vi.fn(async () => undefined),
  };
  install({
    saveCard: () => card({ version: 4 }),
    addCertificate: () => ({ card: card() }),
    patchCertificate: () => card(),
    removeCertificate: () => card(),
    setVisibility: () => card(),
  });
  reload = { branch: vi.fn(), team: vi.fn(), card: vi.fn() };
  close = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.mocked(renderPdfPage1).mockReset();
});

const info = { branch_id: 'b1' } as unknown as BranchInfo;
function mount(c: StaffCard, action: BranchAction = { kind: 'editCard', staffId: 'S1' }, viewer: 'owner' | 'manager' = 'owner') {
  return render(
    <Providers me={en}>
      <BranchDialogs action={action} branchId="b1" role="trainer" staff={powersOf("trainer")} info={info} card={c} viewer={viewer} reload={reload} close={close} />
    </Providers>,
  );
}
const group = (host: HTMLElement, label: string) => [...host.querySelectorAll('[role="group"]')].find((g) => g.textContent?.startsWith(label))!;
const chooseFor = (host: HTMLElement, label: string) => click(buttonByText(group(host, label) as HTMLElement, 'Choose file'));
const saveButton = (host: HTMLElement) => [...host.querySelectorAll('footer button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
const calls = (name: string) => call.mock.calls.filter((c) => c[0] === name);
async function typeBio(host: HTMLElement, value: string) {
  const bio = host.querySelector<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(bio, value);
    bio.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('card editor expiry', () => {
  it('pictures whose links stay bad re-read the card once, not again', async () => {
    const withLinks = (n: number) =>
      card({
        photo: { ...ref('photo'), url: `https://x.test/photo-link${n}` },
        certificates: [{ ...cert('c1', 0), preview: { ...ref('p-c1'), url: `https://x.test/p-c1-link${n}` } }],
      });
    let reads = 0;
    function Harness() {
      const [n, setN] = useState(0);
      const again = () => {
        reads += 1;
        setN((v) => v + 1);
      };
      return (
        <Providers me={en}>
          <BranchDialogs
            action={{ kind: 'editCard', staffId: 'S1' }}
            branchId="b1"
            role="trainer"
            staff={powersOf("trainer")}
            info={info}
            card={withLinks(n)}
            viewer="owner"
            reload={{ branch: vi.fn(), team: vi.fn(), card: again }}
            close={close}
          />
        </Providers>
      );
    }
    media.image.mockImplementation(async () => ({ ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } }));
    render(<Harness />);
    await flush(12);
    expect(reads).toBe(1);
    await flush(12);
    expect(reads).toBe(1);
  });
});

describe('card editor', () => {
  it('Save uploads the new photo then sends saveCard with photo_media_id', async () => {
    const host = mount(card());
    await chooseFor(host, 'Photo');
    expect(media.upload).not.toHaveBeenCalled();
    await click(saveButton(host));
    await flush(6);
    expect(media.upload).toHaveBeenCalledWith('tok-photo', 'staff_photo', 'trainer');
    expect(calls('saveCard')).toHaveLength(1);
    expect(calls('saveCard')[0]!.slice(1, 5)).toEqual(['b1', 'S1', { expected_version: 3, photo_media_id: 'id-tok-photo' }, 'trainer']);
    expect(close).toHaveBeenCalled();
  });

  it('a stored photo has no Remove; a picked one can be dropped back to the stored one', async () => {
    const host = mount(card({ photo: ref('photo') }));
    expect(host.querySelector('[data-testid="photo-remove"]')).toBeNull();
    await chooseFor(host, 'Photo');
    expect(host.querySelector('[data-testid="photo-remove"]')).not.toBeNull();
    await click(host.querySelector('[data-testid="photo-remove"]'));
    expect(host.querySelector('[data-testid="photo-preview"]')).toBeNull();
    expect(host.querySelector('[data-testid="photo-remove"]')).toBeNull();
    expect(saveButton(host).disabled).toBe(true);
  });

  it('a stored background can still be removed and sends background_media_id null', async () => {
    const host = mount(card({ background: ref('bg') }));
    await click(host.querySelector('[data-testid="background-remove"]'));
    await click(saveButton(host));
    await flush(6);
    expect(calls('saveCard')[0]!.slice(1, 5)).toEqual(['b1', 'S1', { expected_version: 3, background_media_id: null }, 'trainer']);
  });

  it('a failed upload keeps the chosen photo and sends no saveCard', async () => {
    media.upload.mockResolvedValueOnce({ ok: false, problem: { status: 502, code: 'UPLOAD_FAILED', fieldErrors: [] } });
    const host = mount(card());
    await chooseFor(host, 'Photo');
    await click(saveButton(host));
    await flush(6);
    expect(calls('saveCard')).toHaveLength(0);
    expect(host.textContent).toContain('We could not upload the file. You can try again.');
    expect(host.querySelector('[data-testid="photo-preview"]')).not.toBeNull();
    // A retry reserves a fresh upload and then saves.
    await click(saveButton(host));
    await flush(6);
    expect(media.upload).toHaveBeenCalledTimes(2);
    expect(calls('saveCard')).toHaveLength(1);
  });

  it('a network retry reuses the uploaded photo id and the same idempotency key', async () => {
    let n = 0;
    install({ saveCard: () => (n++ === 0 ? { ok: false, network: true } : card({ version: 4 })) });
    const host = mount(card());
    await chooseFor(host, 'Photo');
    await click(saveButton(host));
    await flush(6);
    expect(close).not.toHaveBeenCalled();
    await click(saveButton(host));
    await flush(6);
    expect(media.upload).toHaveBeenCalledTimes(1);
    const sent = calls('saveCard');
    expect(sent).toHaveLength(2);
    expect(sent[1]![3]).toEqual(sent[0]![3]);
    expect(sent[1]![5]).toEqual(sent[0]![5]);
    expect(close).toHaveBeenCalled();
  });

  it('replacing the chosen photo after an upload reserves a fresh id', async () => {
    let n = 0;
    install({ saveCard: () => (n++ === 0 ? { ok: false, network: true } : card({ version: 4 })) });
    const host = mount(card());
    await chooseFor(host, 'Photo');
    await click(saveButton(host));
    await flush(6);
    await chooseFor(host, 'Photo');
    await click(saveButton(host));
    await flush(6);
    expect(media.upload).toHaveBeenCalledTimes(2);
  });

  it('the certificate Save holds the floppy disk', async () => {
    install({});
    media.choose.mockResolvedValue({ ok: true, data: { file: prepared('tok-cfile'), preview: prepared('tok-cprev'), pdf: null } });
    const host = mount(card());
    await click(buttonByText(host, 'Add certificate'));
    await chooseFor(host, 'Certificate');
    await flush(6);
    expect(host.querySelector('[data-testid="cert-save"] [data-icon="floppy-disk"]')).not.toBeNull();
  });

  it('a network retry of a certificate add reuses both media ids', async () => {
    let n = 0;
    install({ addCertificate: () => (n++ === 0 ? { ok: false, network: true } : { card: card() }) });
    media.choose.mockResolvedValue({ ok: true, data: { file: prepared('tok-cfile'), preview: prepared('tok-cprev'), pdf: null } });
    const host = mount(card());
    await click(buttonByText(host, 'Add certificate'));
    await chooseFor(host, 'Certificate');
    await flush(6);
    await typeInto(host.querySelector('[data-testid="cert-title"]'), 'Level 2');
    await click(host.querySelector('[data-testid="cert-save"]'));
    await flush(6);
    await click(host.querySelector('[data-testid="cert-save"]'));
    await flush(6);
    expect(media.upload).toHaveBeenCalledTimes(2);
    const sent = calls('addCertificate');
    expect(sent).toHaveLength(2);
    expect(sent[1]![3]).toEqual(sent[0]![3]);
    expect(sent[1]![5]).toEqual(sent[0]![5]);
  });

  it('a PDF certificate uploads the file and its rendered preview, then addCertificate with both ids', async () => {
    vi.mocked(renderPdfPage1).mockResolvedValue(new Uint8Array([255, 216, 255]));
    media.choose.mockResolvedValue({ ok: true, data: pdfChosen });
    const host = mount(card());
    await click(buttonByText(host, 'Add certificate'));
    await chooseFor(host, 'Certificate');
    await flush(6);
    expect(media.fromBytes).toHaveBeenCalledWith('preview', new Uint8Array([255, 216, 255]));
    await typeInto(host.querySelector('[data-testid="cert-title"]'), '  Level 2 coach ');
    await click(host.querySelector('[data-testid="cert-save"]'));
    await flush(6);
    expect(media.upload.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['tok-pdf', 'certificate_file'],
      ['tok-preview', 'certificate_preview'],
    ]);
    expect(calls('addCertificate')[0]!.slice(1, 5)).toEqual([
      'b1',
      'S1',
      { title: 'Level 2 coach', file_media_id: 'id-tok-pdf', preview_media_id: 'id-tok-preview' },
      'trainer',
    ]);
  });

  it('removing a certificate asks first', async () => {
    const host = mount(card({ certificates: [cert('c1', 1)] }));
    await click(host.querySelector('[data-testid="cert-remove-c1"]'));
    expect(calls('removeCertificate')).toHaveLength(0);
    expect(host.textContent).toContain('Remove this certificate from the card?');
    const confirm = [...host.querySelectorAll('dialog')].at(-1) as HTMLElement;
    await click(buttonByText(confirm, 'Remove'));
    await flush(6);
    expect(calls('removeCertificate')[0]!.slice(1, 6)).toEqual(['b1', 'S1', 'c1', { expected_version: 4 }, 'trainer']);
  });

  it("a bad instagram link is refused with the phone's text", async () => {
    const host = mount(card());
    const input = host.querySelector<HTMLInputElement>('[data-testid="link-instagram"]')!;
    await typeInto(input, 'http://example.com/me');
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(host.textContent).toContain('This link is not valid for this network. Use a full address that starts with https.');
    expect(saveButton(host).disabled).toBe(true);
    expect(calls('saveCard')).toHaveLength(0);
  });

  it('visibility toggles send setVisibility', async () => {
    install({ setVisibility: () => card({ certificates: [cert('c1', 1)] }) });
    const host = mount(card({ certificates: [cert('c1', 1)] }), { kind: 'manageVisibility', staffId: 'S1' }, 'manager');
    await click(host.querySelector('[data-testid="vis-card"]'));
    await click(host.querySelector('[data-testid="vis-cert-c1"]'));
    await typeInto(host.querySelector('[data-testid="reason-input"]'), 'Complaint');
    await click(host.querySelector('[data-testid="visibility-apply"]'));
    await flush(6);
    const sent = calls('setVisibility');
    expect(sent).toHaveLength(2);
    expect(sent[0]!.slice(1, 5)).toEqual(['b1', 'S1', { target: 'card', hidden: true, reason: 'Complaint', expected_version: 3 }, 'trainer']);
    expect(sent[1]![3]).toEqual({ target: 'certificate', certificate_id: 'c1', hidden: true, reason: 'Complaint', expected_version: 4 });
  });

  it('a VERSION_CONFLICT reloads the card and keeps the input', async () => {
    install({ saveCard: () => ({ ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }) });
    const host = mount(card());
    await typeBio(host, 'New bio');
    await click(saveButton(host));
    await flush(6);
    expect(reload.card).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('New bio');
  });

  it("a manager editing another person's card sends their staffId", async () => {
    const host = mount(card({ staff_id: 'S9', display_name: 'Noa' }), { kind: 'editCard', staffId: 'S9' }, 'manager');
    expect(host.querySelector('dialog')?.getAttribute('aria-label')).toContain('Noa');
    await typeBio(host, 'Hi');
    // A manager's edit needs a reason.
    await click(saveButton(host));
    expect(calls('saveCard')).toHaveLength(0);
    await typeInto(host.querySelector('[data-testid="reason-input"]'), 'Typo');
    await click(saveButton(host));
    await flush(6);
    expect(calls('saveCard')[0]!.slice(1, 4)).toEqual(['b1', 'S9', { expected_version: 3, bio: 'Hi', reason: 'Typo' }]);
  });
});

describe('card editor on the owner own card in a role without a team card', () => {
  const mountAs = (role: 'receptionist' | 'consultant' | 'manager', c: StaffCard) =>
    render(
      <Providers me={en}>
        <BranchDialogs action={{ kind: 'editCard', staffId: 'S1' }} branchId="b1" role={role} staff={powersOf(role)} info={info} card={c} viewer="owner" reload={reload} close={close} />
      </Providers>,
    );
  const labels = (host: HTMLElement) => [...host.querySelectorAll('[role="group"]')].map((g) => g.textContent ?? '');

  it('shows photo and certificate controls to a receptionist, and no background control', async () => {
    const host = mountAs('receptionist', card({ roles: [] }));
    await flush();
    expect(labels(host).some((l) => l.startsWith('Photo'))).toBe(true);
    expect(labels(host).some((l) => l.startsWith('Background'))).toBe(false);
    expect(host.querySelector('[data-testid="cert-add"]')).not.toBeNull();
    await chooseFor(host, 'Photo');
    await flush();
    await click(saveButton(host));
    await flush(6);
    expect(media.upload).toHaveBeenCalledWith('tok-photo', 'staff_photo', 'receptionist');
    expect(calls('saveCard')[0]!.slice(1, 5)).toEqual(['b1', 'S1', { expected_version: 3, photo_media_id: 'id-tok-photo' }, 'receptionist']);
  });

  it('keeps the background control for a consultant and a manager', async () => {
    for (const role of ['consultant', 'manager'] as const) {
      const host = mountAs(role, card({ roles: [] }));
      await flush();
      expect(labels(host).some((l) => l.startsWith('Background')), role).toBe(true);
      cleanup();
    }
  });
});

describe('card editor required marks', () => {
  it('a manager editing a card: the reason is starred, the bio is not', async () => {
    const host = mount(card({ staff_id: 'S9', display_name: 'Noa' }), { kind: 'editCard', staffId: 'S9' }, 'manager');
    expectStarred(host.querySelector('[data-testid="reason-input"]') as HTMLElement);
    expectNotStarred(host.querySelector('textarea'));
  });

  it('the owner has no reason field; the photo drop is not starred', async () => {
    const host = mount(card());
    expect(host.querySelector('[data-testid="reason-input"]')).toBeNull();
    expect(group(host, 'Photo').querySelector('.field-required')).toBeNull();
  });

  it('the certificate rename field is starred', async () => {
    const host = mount(card({ certificates: [cert('c1', 1)] }));
    await click(buttonByText(host, 'Rename'));
    const field = host.querySelector('.ce-rename input') as HTMLElement;
    expect(field).not.toBeNull();
    expectStarred(field);
  });

  it('the certificate drop is starred and the name field is starred once a file is picked', async () => {
    media.choose.mockResolvedValue({ ok: true, data: { file: prepared('tok-cfile'), preview: prepared('tok-cprev'), pdf: null } });
    const host = mount(card());
    await click(buttonByText(host, 'Add certificate'));
    expect(group(host, 'Certificate').querySelector('.field-required')).not.toBeNull();
    await chooseFor(host, 'Certificate');
    await flush(6);
    expectStarred(host.querySelector('[data-testid="cert-title"]') as HTMLElement);
  });

  it('the visibility dialog reason is starred', async () => {
    const host = mount(card({ certificates: [cert('c1', 1)] }), { kind: 'manageVisibility', staffId: 'S1' }, 'manager');
    expectStarred(host.querySelector('[data-testid="reason-input"]') as HTMLElement);
  });
});
