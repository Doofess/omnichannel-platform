// @vitest-environment jsdom
import { powersOf } from '../powers';
import type { BranchInfo, Certificate, MediaRef, StaffCard } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { BranchDialogs, type BranchDialogsProps } from '../../../src/renderer/branch/BranchDialogs';
import { BranchPage } from '../../../src/renderer/branch/BranchPage';
import { openPdf } from '../../../src/renderer/pdf/pdf';
import { PdfViewer } from '../../../src/renderer/pdf/PdfViewer';
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { en } from '../appointments/bookFixtures';
import { installApi } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, flush, render, stubMatchMedia } from '../helpers';

vi.mock('../../../src/renderer/pdf/pdf', () => ({ openPdf: vi.fn() }));

beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
});
afterEach(() => {
  cleanup();
  vi.mocked(openPdf).mockReset();
});

const ref = (media_id: string, url: string, content_type: MediaRef['content_type']): MediaRef => ({
  media_id,
  url,
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type,
  byte_size: 10,
});

const cert = (id: string, type: 'image/jpeg' | 'application/pdf', url = `https://x.test/${id}`): Certificate => ({
  id,
  title: `Cert ${id}`,
  file: ref(`f-${id}`, url, type),
  preview: ref(`p-${id}`, `${url}-preview`, 'image/jpeg'),
  position: 0,
  version: 1,
});

const info = {
  branch_id: 'b1',
  name_he: 'ג',
  name_en: 'G',
  address_he: 'כ',
  address_en: 'A',
  location: null,
  map_links: null,
  phones: { reception: null, customer_service: null, whatsapp: null },
  whatsapp_url: 'https://wa.me/97235550101',
  background: null,
  gallery: [],
  hours: { timezone: 'Asia/Jerusalem', days: [] },
  version: 1,
  media_complete: true,
} as unknown as BranchInfo;
const card = (certs: Certificate[]): StaffCard => ({
  staff_id: 'S1',
  display_name: 'Dana',
  roles: ['trainer'],
  bio: null,
  photo: null,
  background: null,
  certificates: certs,
  social_links: [],
  phone: null,
  version: 1,
  media_complete: true,
});

function fakeDoc(pages = 3) {
  const rendered: Array<{ page: number; scale: number }> = [];
  const destroy = vi.fn().mockResolvedValue(undefined);
  const doc = {
    numPages: pages,
    destroy,
    getPage: vi.fn(async (n: number) => ({
      width: 600,
      height: 800,
      render: (canvas: HTMLCanvasElement, scale: number) => {
        canvas.width = Math.round(600 * scale);
        rendered.push({ page: n, scale });
        return { promise: Promise.resolve(), cancel: vi.fn() };
      },
    })),
  };
  return { doc, rendered, destroy };
}

const expired = { ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } };
const pdfFile = { ok: true, data: { contentType: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) } };

function mountDialog(certificate: Certificate, media: Record<string, unknown>, over: Partial<BranchDialogsProps> = {}) {
  (window as unknown as { desktop: Record<string, unknown> }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    media,
  };
  const reload = { branch: vi.fn(), team: vi.fn(), card: vi.fn() };
  const close = vi.fn();
  const host = render(
    <Providers me={en}>
      <BranchDialogs
        action={{ kind: 'certificate', staffId: 'S1', certificate }}
        branchId="b1"
        role="receptionist"
        staff={powersOf("receptionist")}
        info={info}
        card={card([certificate])}
        reload={reload}
        close={close}
        {...over}
      />
    </Providers>,
  );
  return { host, reload, close };
}

function mountViewer() {
  return render(
    <Providers me={en}>
      <PdfViewer bytes={new Uint8Array([1])} />
    </Providers>,
  );
}

describe('certificate viewer', () => {
  it('the viewer pages forward and back and shows "page 2 of 3"', async () => {
    const { doc, rendered } = fakeDoc(3);
    vi.mocked(openPdf).mockResolvedValue(doc);
    const host = mountViewer();
    await flush();
    expect(host.textContent).toContain('Page 1 of 3');
    expect(buttonByText(host, 'Previous page')!.disabled).toBe(true);
    await click(buttonByText(host, 'Next page'));
    await flush();
    expect(host.textContent).toContain('Page 2 of 3');
    expect(rendered.at(-1)!.page).toBe(2);
    await click(buttonByText(host, 'Next page'));
    await flush();
    expect(host.textContent).toContain('Page 3 of 3');
    expect(buttonByText(host, 'Next page')!.disabled).toBe(true);
    await click(buttonByText(host, 'Previous page'));
    await flush();
    expect(host.textContent).toContain('Page 2 of 3');
    expect(rendered.at(-1)!.page).toBe(2);
  });

  it('zooms in and out and fits to width', async () => {
    const { doc, rendered, destroy } = fakeDoc(1);
    vi.mocked(openPdf).mockResolvedValue(doc);
    const host = mountViewer();
    await flush();
    const first = rendered.at(-1)!.scale;
    await click(buttonByText(host, 'Zoom in'));
    await flush();
    expect(rendered.at(-1)!.scale).toBeGreaterThan(first);
    await click(buttonByText(host, 'Zoom out'));
    await click(buttonByText(host, 'Zoom out'));
    await flush();
    expect(rendered.at(-1)!.scale).toBeLessThan(first);
    await click(buttonByText(host, 'Fit to width'));
    await flush();
    expect(rendered.at(-1)!.scale).toBeCloseTo(first);
    cleanup();
    expect(destroy).toHaveBeenCalled();
  });

  it('an unreadable PDF shows the phone text instead of a blank view', async () => {
    vi.mocked(openPdf).mockRejectedValue(new Error('bad'));
    const host = mountViewer();
    await flush();
    expect(host.textContent).toContain('We could not read this PDF');
    expect(host.querySelector('canvas')).toBeNull();
  });

  it('an image certificate opens zoomable', async () => {
    const media = { image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })), file: vi.fn() };
    const { host } = mountDialog(cert('c1', 'image/jpeg'), media);
    await flush();
    expect(host.querySelector('dialog')?.getAttribute('aria-label')).toBe('Cert c1');
    expect(media.file).not.toHaveBeenCalled();
    const stage = host.querySelector<HTMLElement>('[data-testid="certificate-image"]')!;
    expect(stage.querySelector('img')?.getAttribute('alt')).toBe('Cert c1');
    // The stylesheet sizes the picture at --zoom x 100% of the stage; 1 is fit to width.
    const zoom = () => Number(stage.style.getPropertyValue('--zoom'));
    expect(zoom()).toBe(1);
    await click(buttonByText(host, 'Zoom in'));
    expect(zoom()).toBeGreaterThan(1);
    await click(buttonByText(host, 'Fit to width'));
    expect(zoom()).toBe(1);
    await click(buttonByText(host, 'Zoom out'));
    expect(zoom()).toBeLessThan(1);
  });

  it('a PDF certificate opens the viewer', async () => {
    vi.mocked(openPdf).mockResolvedValue(fakeDoc(3).doc);
    const media = { image: vi.fn(), file: vi.fn(async () => pdfFile) };
    const { host } = mountDialog(cert('c2', 'application/pdf'), media);
    await flush(6);
    expect(media.file).toHaveBeenCalledWith('https://x.test/c2');
    expect(host.querySelector('canvas')).not.toBeNull();
    expect(host.textContent).toContain('Page 1 of 3');
    expect(media.image).not.toHaveBeenCalled();
  });

  it('an expired PDF link reads the card once, then shows the unreadable text without looping', async () => {
    const media = { image: vi.fn(), file: vi.fn(async () => expired) };
    const { host, reload } = mountDialog(cert('c3', 'application/pdf'), media);
    await flush(6);
    expect(reload.card).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('We could not read this PDF');
    await flush(6);
    expect(reload.card).toHaveBeenCalledTimes(1);
  });

  it('an image certificate whose link stays bad re-reads the card once, not again', async () => {
    let reads = 0;
    installApi({
      publicBranch: () => info,
      team: () => [{ staff_id: 'S1', display_name: 'Dana', roles: ['trainer'], photo: null }],
      card: () => {
        reads += 1;
        return card([cert('c5', 'image/jpeg', `https://x.test/c5-link${reads}`)]);
      },
    });
    const w = window as unknown as { desktop: Record<string, unknown> };
    // Every read hands out a new signed link and Storage refuses the certificate's link each time; the previews load.
    w.desktop.media = {
      image: vi.fn(async (url: string) => (url.endsWith('-preview') ? { ok: true, data: 'data:image/jpeg;base64,AAA' } : expired)),
      file: vi.fn(),
    };
    const host = render(
      <Providers me={en}>
        <BranchPage branchId="b1" role="receptionist" staff={powersOf("receptionist")} />
      </Providers>,
    );
    await flush();
    await click(host.querySelector('[data-testid="team-row-S1"]'));
    await flush();
    expect(reads).toBe(1);
    await click(host.querySelector('[data-testid="certificate-c5"]'));
    await flush(10);
    expect(reads).toBe(2);
    await flush(10);
    expect(reads).toBe(2);
  });

  it('a certificate tile on the Branch section opens the dialog', async () => {
    const certs = [cert('c4', 'image/jpeg')];
    installApi({
      publicBranch: () => info,
      team: () => [{ staff_id: 'S1', display_name: 'Dana', roles: ['trainer'], photo: null }],
      card: () => card(certs),
    });
    const w = window as unknown as { desktop: Record<string, unknown> };
    w.desktop.media = { image: vi.fn(async () => ({ ok: true, data: 'data:image/jpeg;base64,AAA' })), file: vi.fn() };
    const host = render(
      <Providers me={en}>
        <BranchPage branchId="b1" role="receptionist" staff={powersOf("receptionist")} />
      </Providers>,
    );
    await flush();
    await click(host.querySelector('[data-testid="team-row-S1"]'));
    await flush();
    await click(host.querySelector('[data-testid="certificate-c4"]'));
    await flush();
    expect(host.querySelector('dialog[aria-label="Cert c4"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="certificate-image"]')).not.toBeNull();
  });
});
