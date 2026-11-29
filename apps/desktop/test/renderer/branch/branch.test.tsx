// @vitest-environment jsdom
import type { BranchInfo, MediaRef, StaffCard, TeamMember } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { BranchPage } from '../../../src/renderer/branch/BranchPage';
import branchCss from '../../../src/renderer/branch/branch.css?raw';
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { en } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';

beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
});
afterEach(cleanup);

const ref = (media_id: string, url: string): MediaRef => ({
  media_id,
  url,
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type: 'image/jpeg',
  byte_size: 10,
});

const info = (over: Partial<BranchInfo> = {}): BranchInfo => ({
  branch_id: 'b1',
  name_he: 'גולדס',
  name_en: 'Gold Landmark',
  address_he: 'כתובת',
  address_en: '1 Example St',
  location: { lat: 32.07, lng: 34.78, google_place_id: null },
  map_links: {
    google: 'https://www.google.com/maps/search/?api=1&query=32.07,34.78',
    waze: 'https://waze.com/ul?ll=32.07,34.78&navigate=yes',
    apple: 'https://maps.apple.com/?ll=32.07,34.78&q=x',
  },
  phones: {
    customer_service: { e164: '+97235550101', tel_url: 'tel:+97235550101', whatsapp_url: 'https://wa.me/97235550101' },
    whatsapp: null,
  },
  whatsapp_url: 'https://wa.me/97235550101',
  background: null,
  gallery: [],
  hours: { timezone: 'Asia/Jerusalem', days: [] },
  version: 3,
  media_complete: true,
  ...over,
});

const TEAM: TeamMember[] = [
  { staff_id: 'S2', display_name: 'Eli Cohen', roles: ['consultant'], photo: null },
  { staff_id: 'S1', display_name: 'Dana Levi', roles: ['trainer'], photo: null },
];

const card = (staff_id: string, over: Partial<StaffCard> = {}): StaffCard => ({
  staff_id,
  display_name: staff_id === 'S1' ? 'Dana Levi' : 'Eli Cohen',
  roles: [staff_id === 'S1' ? 'trainer' : 'consultant'],
  bio: `About ${staff_id}`,
  photo: null,
  background: null,
  certificates: [],
  social_links: [],
  phone: null,
  version: 1,
  media_complete: true,
  ...over,
});

const expired = { ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } };

type Mount = {
  branch?: () => BranchInfo;
  own?: string | null;
  image?: (url: string) => unknown;
  handlers?: Record<string, Handler>;
  brand?: 'golds' | 'gymbro';
};

function mount(role: StaffRole, o: Mount = {}) {
  const call = installApi({
    publicBranch: () => (o.branch ?? info)(),
    team: () => TEAM,
    card: (_b, id) =>
      card(
        String(id),
        id === 'S1'
          ? {
              phone: { e164: '+972501234567', whatsapp_url: 'https://wa.me/972501234567' },
              social_links: [{ platform: 'instagram', url: 'https://instagram.com/dana' }],
            }
          : {},
      ),
    myCard: () => (o.own ? card(o.own) : { ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } }),
    ...o.handlers,
  });
  const image = vi.fn(async (url: string) => (o.image ? o.image(url) : { ok: true, data: 'data:image/jpeg;base64,AAA' }));
  (window as unknown as { desktop: Record<string, unknown> }).desktop.media = { image };
  const host = render(
    <Providers me={en} brand={o.brand}>
      <BranchPage branchId="b1" role={role} staff={powersOf(role)} />
    </Providers>,
  );
  return { host, call, image };
}
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const pencilByName = (host: ParentNode, name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
const row = (host: ParentNode, id: string) => host.querySelector<HTMLElement>(`[data-testid="team-row-${id}"]`);

describe('branch section', () => {
  it('the_title_carries_the_place_icon_D437', async () => {
    const { host } = mount('receptionist');
    await flush();
    expect(host.querySelector('h1 > svg[data-icon="map-pin"]')).not.toBeNull();
  });

  it('the heading is the branch name with the address under it, outside the heading', async () => {
    const { host } = mount('manager');
    await flush();
    const h1 = host.querySelector('h1#branch-title')!;
    expect(h1.textContent).toBe('Gold Landmark');
    expect(h1.querySelector('svg[data-icon="map-pin"]')).not.toBeNull();
    const address = host.querySelector('.branch-head .branch-address')!;
    expect(address.textContent).toBe('1 Example St');
    expect(h1.contains(address)).toBe(false);
    // the pane no longer repeats either
    expect(host.querySelector('.bp-name')).toBeNull();
    expect(host.querySelector('.bp-address')).toBeNull();
    expect(host.textContent!.split('Gold Landmark')).toHaveLength(2);
    expect(host.textContent!.split('1 Example St')).toHaveLength(2);
  });

  it('the hero picture is decoration, so a screen reader hears the name once, in the heading', async () => {
    const { host } = mount('receptionist', { branch: () => info({ background: ref('bg', 'https://s/bg') }) });
    await flush();
    const hero = host.querySelector('[data-testid="branch-hero"] img');
    expect(hero).not.toBeNull();
    expect(hero!.getAttribute('alt')).toBe('');
  });

  it('before the branch loads the heading says Branch, with no address and no pencil', async () => {
    const { host } = mount('manager', { branch: () => new Promise(() => {}) as never });
    await flush();
    expect(host.querySelector('h1#branch-title')!.textContent).toBe('Branch');
    expect(host.querySelector('.branch-address')).toBeNull();
    expect(pencilByName(host, 'Edit branch page')).toBeNull();
  });

  it('after a failure the heading says Branch and there is no pencil, even for a manager', async () => {
    const { host } = mount('manager', { handlers: { publicBranch: () => ({ ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } }) } });
    await flush();
    expect(host.querySelector('h1#branch-title')!.textContent).toBe('Branch');
    expect(host.querySelector('.branch-address')).toBeNull();
    expect(pencilByName(host, 'Edit branch page')).toBeNull();
    expect(buttonByText(host, 'Try again')).not.toBeNull();
  });

  it("under Gold's the logo sits at the header's end with no text alternative; under GymBro there is none", async () => {
    const golds = mount('receptionist', { brand: 'golds' });
    await flush();
    const logo = golds.host.querySelector<HTMLImageElement>('.branch-head [data-testid="chain-logo"]')!;
    expect(logo).not.toBeNull();
    expect(logo.tagName).toBe('IMG');
    expect(logo.getAttribute('alt')).toBe('');
    expect(logo.getAttribute('src')).toMatch(/golds-logo/);
    expect(golds.host.querySelector('h1')!.contains(logo)).toBe(false);
    cleanup();
    const gymbro = mount('receptionist', { brand: 'gymbro' });
    await flush();
    expect(gymbro.host.querySelector('[data-testid="chain-logo"]')).toBeNull();
  });

  it("the manager's pencil is the header's last item, after the logo, and not inside the heading", async () => {
    const { host } = mount('manager', { brand: 'golds' });
    await flush();
    const pencil = pencilByName(host, 'Edit branch page')!;
    expect(pencil).not.toBeNull();
    const head = host.querySelector('.branch-head')!;
    expect(head.contains(pencil)).toBe(true);
    expect(host.querySelector('h1')!.contains(pencil)).toBe(false);
    const logo = head.querySelector('[data-testid="chain-logo"]')!;
    expect(logo.compareDocumentPosition(pencil) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.querySelector('.branch-head-end')!.lastElementChild).toBe(pencil);
    await click(pencil);
    await flush();
    expect(document.body.textContent).toContain('Edit Branch Page'); // the info editor's title
  });

  it('an open staff card hides the branch pencil, so the only pencil is the card one, and Back brings it again', async () => {
    const { host } = mount('manager');
    await flush();
    await click(row(host, 'S1'));
    await flush();
    expect(pencilByName(host, 'Edit card')).not.toBeNull();
    expect(pencilByName(host, 'Edit branch page')).toBeNull();
    await click(buttonByText(host, 'Branch'));
    await flush();
    expect(pencilByName(host, 'Edit branch page')).not.toBeNull();
  });

  it('the header row places its end group by reading direction, never by a physical side', () => {
    // jsdom has no layout, so the RTL mirror (pencil at the far left in Hebrew) is held by the CSS itself.
    const rules = [...branchCss.matchAll(/(\.branch-(?:head[\w-]*|title|address))\s*\{([^}]*)\}/g)];
    expect(rules.map(([, selector]) => selector)).toEqual(
      expect.arrayContaining(['.branch-head', '.branch-head-title', '.branch-head-end', '.branch-title', '.branch-address']),
    );
    for (const [, selector, body] of rules) {
      expect(body, selector).not.toMatch(/\b(left|right)\b|-(left|right)\s*:/);
    }
    expect(branchCss).toMatch(/\.branch-head-end\s*\{[^}]*margin-inline-start:\s*auto/);
  });

  it("the logo and pencil sit at the header's top, centred on the name's first line, not on the block", () => {
    // jsdom has no layout, so the alignment is held by the CSS itself (D541: the pencil is in the corner).
    const head = /\.branch-head\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(head).toMatch(/align-items:\s*flex-start/);
    expect(head).not.toMatch(/align-items:\s*center/);
    expect(head).toMatch(/--branch-end-size:\s*40px/);
    expect(head).toMatch(/--branch-title-line:\s*calc\(1\.5 \* var\(--step-1\)\)/);
    // the end group drops by half of what the first line lacks of the 40px icons; the name drops by the opposite half
    const end = /\.branch-head-end\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(end).toMatch(/margin-block-start:\s*max\(0px,\s*calc\(\(var\(--branch-title-line\) - var\(--branch-end-size\)\) \/ 2\)\)/);
    const title = /\.branch-title\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(title).toMatch(/line-height:\s*var\(--branch-title-line\)/);
    // ...but only beside the badge or the pencil: with an empty end group (GymBro look, no editor) it starts at the top
    expect(title).not.toMatch(/margin-block-start/);
    const beside = /\.branch-head:has\(> \.branch-head-end:not\(:empty\)\) \.branch-title\s*\{([^}]*)\}/.exec(branchCss)?.[1];
    expect(beside).toMatch(/margin-block-start:\s*max\(0px,\s*calc\(\(var\(--branch-end-size\) - var\(--branch-title-line\)\) \/ 2\)\)/);
  });

  it('the address wraps rather than being cut, since the page shows it nowhere else', () => {
    const rule = /\.branch-address\s*\{([^}]*)\}/.exec(branchCss);
    expect(rule).not.toBeNull();
    expect(rule![1]).not.toMatch(/white-space:\s*nowrap|text-overflow:\s*ellipsis/);
  });

  it('a long name and address scroll inside a block capped at 40% of the section, so the body keeps the rest', () => {
    // jsdom has no layout, so the cap is held by the CSS itself. A percentage would not resolve on a flex item in
    // an auto-height header, so the section's own height (never below its 360px minimum) is a custom property.
    const section = /\.branch\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(section).toMatch(/--branch-block-size:\s*max\(360px,\s*calc\(100dvh - var\(--titlebar-height\) - 2 \* var\(--space-xxl\)\)\)/);
    expect(section).toMatch(/block-size:\s*var\(--branch-block-size\)/);
    const title = /\.branch-head-title\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(title).toMatch(/max-block-size:\s*calc\(var\(--branch-block-size\) \* 0\.4\)/);
    expect(title).toMatch(/overflow-y:\s*auto/);
    // the logo and the pencil stay in view: their group neither scrolls nor clips
    const end = /\.branch-head-end\s*\{([^}]*)\}/.exec(branchCss)![1]!;
    expect(end).not.toMatch(/overflow|max-block-size/);
  });

  it('a 300-character address renders in full under the title block, never cut in the DOM', async () => {
    const long = `${'Long Street Name '.repeat(18)}`.slice(0, 300);
    expect(long).toHaveLength(300);
    const { host } = mount('manager', { branch: () => info({ address_en: long }) });
    await flush();
    const address = host.querySelector('.branch-head-title .branch-address')!;
    expect(address).not.toBeNull();
    expect(address.textContent).toBe(long);
    expect(host.querySelector('.branch-head-title h1#branch-title')).not.toBeNull();
    expect(host.querySelector('.branch-head-end')!.contains(address)).toBe(false);
  });

  it('editors keep Gallery and Map location in the pane; others have neither', async () => {
    const m = mount('manager');
    await flush();
    const pane = m.host.querySelector('.bp')!;
    expect(pane.contains(buttonByText(m.host, 'Gallery'))).toBe(true);
    expect(pane.contains(buttonByText(m.host, 'Map location'))).toBe(true);
    expect(buttonByText(m.host, 'Edit branch page')).toBeNull(); // the old wide button is gone
    cleanup();
    const r = mount('receptionist');
    await flush();
    expect(buttonByText(r.host, 'Gallery')).toBeNull();
    expect(buttonByText(r.host, 'Map location')).toBeNull();
    expect(r.host.querySelector('.bp-edit')).toBeNull();
  });

  it("the team list shows each person's role and photo fallback initials", async () => {
    const { host } = mount('receptionist');
    await flush();
    const rows = [...host.querySelectorAll('[data-testid^="team-row-"]')];
    // Sorted by name; the role in words; a missing photo shows initials, not a broken image.
    expect(rows.map((r) => r.textContent)).toEqual(['DLDana LeviTraining', 'ECEli CohenConsulting']);
    expect(rows.every((r) => r.querySelector('img') === null)).toBe(true);
  });

  it('a staff card shows the role icons before the trainer and consultant words (S08, D514)', async () => {
    const { host } = mount('receptionist', { handlers: { card: (_b, id) => card(String(id), { roles: ['trainer', 'consultant', 'manager'] }) } });
    await flush();
    await click(row(host, 'S1'));
    await flush();
    const line = host.querySelector('[data-testid="staff-card"] .sc-roles')!;
    expect(line.textContent).toBe('Training · Consulting');
    const words = [...line.querySelectorAll<HTMLElement>('[data-role-word]')];
    expect(words.map((w) => w.dataset.roleWord)).toEqual(['trainer', 'consultant']);
    expect(words.every((w) => w.querySelector('svg') !== null)).toBe(true);
  });

  it('a staff card with neither role shows no role line', async () => {
    const { host } = mount('receptionist', { handlers: { card: (_b, id) => card(String(id), { roles: ['manager', 'receptionist'] }) } });
    await flush();
    await click(row(host, 'S1'));
    await flush();
    expect(host.querySelector('[data-testid="staff-card"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="staff-card"] .sc-roles')).toBeNull();
  });

  it('shows the branch name, address, phones as text with Copy and no tel link', async () => {
    const { host } = mount('receptionist');
    await flush();
    expect(host.textContent).toContain('Gold Landmark');
    expect(host.textContent).toContain('1 Example St');
    expect(host.textContent).toContain('03-555-0101');
    expect(host.querySelector('a[href^="tel:"]')).toBeNull();
    // D411: the branch has no separate reception phone, only customer service and the WhatsApp link
    expect(host.querySelector('.ca')!.textContent).not.toContain('Reception');
    expect(host.querySelectorAll('[data-testid^="phone-"]')).toHaveLength(1);
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await click(buttonByText(host, 'Copy'));
    expect(write).toHaveBeenCalledWith('+97235550101');
    // Maps and WhatsApp are links the main process opens in the browser; Apple Maps is the iPhone's, not shown here.
    const hrefs = [...host.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://waze.com/ul?ll=32.07,34.78&navigate=yes');
    expect(hrefs).toContain('https://www.google.com/maps/search/?api=1&query=32.07,34.78');
    expect(hrefs).toContain('https://wa.me/97235550101');
    expect(host.querySelector('a[href="https://wa.me/97235550101"]')!.classList.contains('btn-whatsapp')).toBe(true); // D460
    expect(hrefs.some((h) => h?.includes('apple'))).toBe(false);
  });

  it('customer service is a green WhatsApp link holding the label and the isolated number, with Copy beside it', async () => {
    const { host } = mount('receptionist');
    await flush();
    const row = host.querySelector('[data-testid="phone-+97235550101"]')!;
    const link = row.querySelector<HTMLAnchorElement>('a.btn-whatsapp')!;
    expect(link.getAttribute('href')).toBe('https://wa.me/97235550101');
    expect(link.textContent).toContain('Customer service');
    expect(link.querySelector('bdi[dir="ltr"]')!.textContent).toBe('03-555-0101');
    expect(row.querySelector('button')!.textContent).toBe('Copy');
    // the branch's own link is named for the branch
    const branchLink = [...host.querySelectorAll('a.btn-whatsapp')].find((a) => a !== link)!;
    expect(branchLink.textContent).toBe('Message the branch');
  });

  it('no customer-service number, or a link that is not https, shows no customer-service row', async () => {
    const a = mount('receptionist', { branch: () => info({ phones: { customer_service: null, whatsapp: null } }) });
    await flush();
    expect(a.host.querySelector('[data-testid^="phone-"]')).toBeNull();
    cleanup();
    const cs = { e164: '+97235550101', tel_url: 'tel:+97235550101', whatsapp_url: 'http://wa.me/97235550101' };
    const b = mount('receptionist', { branch: () => info({ phones: { customer_service: cs, whatsapp: null } }) });
    await flush();
    expect(b.host.querySelector('[data-testid^="phone-"]')).toBeNull();
  });

  it('choosing a person shows their card beside the list', async () => {
    const { host, call } = mount('receptionist');
    await flush();
    await click(row(host, 'S1'));
    await flush();
    expect(calls(call, 'card')[0]).toEqual(['card', 'b1', 'S1', 'receptionist']);
    const pane = host.querySelector('[data-testid="staff-card"]')!;
    expect(pane.textContent).toContain('About S1');
    expect(pane.querySelector('h2')?.textContent).toBe('Dana Levi');
    expect(row(host, 'S2')).not.toBeNull(); // the list stays
    expect(pane.textContent).toContain('050-123-4567');
    expect(pane.querySelector('a[href="https://instagram.com/dana"]')).not.toBeNull();
    expect(pane.querySelector('a[href="https://wa.me/972501234567"]')!.classList.contains('btn-whatsapp')).toBe(true); // D460
    expect(pane.querySelector('a[href^="tel:"]')).toBeNull();
    // Back to the branch page.
    await click(buttonByText(host, 'Branch'));
    expect(host.querySelector('[data-testid="staff-card"]')).toBeNull();
    expect(host.textContent).toContain('Gold Landmark');
  });

  it('a hidden photo shows initials', async () => {
    const { host } = mount('manager', {
      handlers: { card: () => card('S1', { photo: null, photo_hidden: true, hidden: true }) },
    });
    await flush();
    await click(row(host, 'S1'));
    await flush();
    const pane = host.querySelector('[data-testid="staff-card"]')!;
    expect(pane.querySelector('.sc-photo img')).toBeNull();
    expect(pane.querySelector('.sc-photo')?.textContent).toBe('DL');
    // A manager also sees which items are hidden.
    expect(pane.querySelectorAll('[data-testid="hidden-badge"]').length).toBe(2);
  });

  it('the manager sees Edit on the branch and on every card; a trainer only on their own', async () => {
    const m = mount('manager');
    await flush();
    expect(pencilByName(m.host, 'Edit branch page')).not.toBeNull();
    expect(buttonByText(m.host, 'Gallery')).not.toBeNull();
    expect(buttonByText(m.host, 'Map location')).not.toBeNull();
    for (const id of ['S1', 'S2']) {
      await click(row(m.host, id));
      await flush();
      expect(pencilByName(m.host, 'Edit card'), `manager card ${id}`).not.toBeNull();
      expect(buttonByText(m.host, 'Manage visibility'), `manager visibility ${id}`).not.toBeNull();
    }
    cleanup();

    const t = mount('trainer', { own: 'S1' });
    await flush();
    expect(pencilByName(t.host, 'Edit branch page')).toBeNull();
    await click(row(t.host, 'S1'));
    await flush();
    expect(pencilByName(t.host, 'Edit card')).not.toBeNull();
    expect(buttonByText(t.host, 'Manage visibility')).toBeNull();
    await click(row(t.host, 'S2'));
    await flush();
    expect(t.host.querySelector('[data-testid="staff-card"]')?.textContent).toContain('About S2');
    expect(pencilByName(t.host, 'Edit card')).toBeNull();
  });

  it('edit buttons follow branch.hours_and_info; the card manager follows the manager family (D335)', async () => {
    for (const [role, edit] of [
      ['vice_manager', true],
      ['area_manager', true],
      ['chain_admin', true],
      ['fitness_manager', false],
      ['receptionist', false],
      ['trainer', false],
      ['consultant', false],
    ] as const) {
      const m = mount(role);
      await flush();
      expect(pencilByName(m.host, 'Edit branch page') !== null, `${role} edit`).toBe(edit);
      expect(buttonByText(m.host, 'Gallery') !== null, `${role} gallery`).toBe(edit);
      expect(buttonByText(m.host, 'Map location') !== null, `${role} location`).toBe(edit);
      await click(row(m.host, 'S2'));
      await flush();
      expect(buttonByText(m.host, 'Manage visibility') !== null, `${role} visibility`).toBe(!['receptionist', 'trainer', 'consultant'].includes(role));
      cleanup();
    }
  });

  it('an expired gallery image reloads the branch once', async () => {
    let reads = 0;
    const { host, image } = mount('receptionist', {
      branch: () => {
        reads += 1;
        return info({ gallery: [ref('g1', reads === 1 ? 'https://s/old' : 'https://s/new')] });
      },
      image: (url) => (url === 'https://s/old' ? expired : { ok: true, data: 'data:image/jpeg;base64,NEW' }),
    });
    for (let i = 0; i < 4; i += 1) await flush();
    expect(reads).toBe(2);
    expect(image).toHaveBeenCalledWith('https://s/old', true);
    expect(image).toHaveBeenCalledWith('https://s/new', true);
    expect(host.querySelector('.gallery img')?.getAttribute('src')).toBe('data:image/jpeg;base64,NEW');
  });

  it('a second expiry right after the reload does not read again', async () => {
    let reads = 0;
    mount('receptionist', {
      branch: () => {
        reads += 1;
        return info({ gallery: [ref('g1', `https://s/link${reads}`)], background: ref('bg', `https://s/bg${reads}`) });
      },
      image: () => expired,
    });
    for (let i = 0; i < 6; i += 1) await flush();
    expect(reads).toBe(2);
  });
});
