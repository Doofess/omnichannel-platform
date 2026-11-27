// @vitest-environment jsdom
import type { BranchInfo, Certificate, MediaRef, StaffCard, TeamMember } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { BranchPage } from '../../../src/renderer/branch/BranchPage';
import { clearImageCache } from '../../../src/renderer/ui/imageCache';
import { en } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { cleanup, click, render, stubMatchMedia } from '../helpers';

// D432: which loads ask main to keep the picture on this PC. A hidden card or a picture with its own hidden mark is
// never kept, in the team list too (its rows carry the same marks for the owner and managers).
beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
});
afterEach(cleanup);

const ref = (media_id: string, url: string, small_url?: string): MediaRef => ({
  media_id,
  url,
  ...(small_url ? { small_url } : {}),
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type: 'image/jpeg',
  byte_size: 10,
});

const info: BranchInfo = {
  branch_id: 'b1',
  name_he: 'גולדס',
  name_en: 'Gold Landmark',
  address_he: 'כתובת',
  address_en: '1 Example St',
  location: null,
  map_links: null,
  phones: { customer_service: { e164: '+97235550101', tel_url: 'tel:+97235550101', whatsapp_url: 'https://wa.me/97235550101' }, whatsapp: null },
  whatsapp_url: 'https://wa.me/97235550101',
  background: ref('bg0', 'https://s/branch-background'),
  gallery: [ref('g1', 'https://s/gallery-full', 'https://s/gallery-small')],
  hours: { timezone: 'Asia/Jerusalem', days: [] },
  version: 3,
  media_complete: true,
};

const TEAM: TeamMember[] = [{ staff_id: 'S1', display_name: 'Dana Levi', roles: ['trainer'], photo: ref('tp', 'https://s/team-full', 'https://s/team-small') }];

const certificate = (over: Partial<Certificate> = {}): Certificate => ({
  id: 'c1',
  title: 'Certificate',
  file: ref('cf', 'https://s/cert-file'),
  preview: ref('cp', 'https://s/cert-preview'),
  position: 1,
  version: 1,
  ...over,
});

const card = (over: Partial<StaffCard> = {}): StaffCard => ({
  staff_id: 'S1',
  display_name: 'Dana Levi',
  roles: ['trainer'],
  bio: 'About S1',
  photo: ref('p1', 'https://s/photo-full', 'https://s/photo-small'),
  background: ref('b1', 'https://s/background'),
  certificates: [certificate()],
  social_links: [],
  phone: null,
  version: 1,
  media_complete: true,
  ...over,
});

async function open(role: StaffRole, cardOver: Partial<StaffCard>, team: TeamMember[] = TEAM) {
  installApi({
    publicBranch: () => info,
    team: () => team,
    card: () => card(cardOver),
    myCard: () => ({ ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } }),
  } as Record<string, Handler>);
  const image = vi.fn(async (_url: string, _keep?: boolean) => ({ ok: true, data: 'data:image/jpeg;base64,AAA' }));
  (window as unknown as { desktop: Record<string, unknown> }).desktop.media = { image };
  const host = render(
    <Providers me={en}>
      <BranchPage branchId="b1" role={role} staff={powersOf(role)} />
    </Providers>,
  );
  await flush();
  await click(host.querySelector<HTMLElement>('[data-testid="team-row-S1"]'));
  await flush();
  await flush();
  return { host, image };
}
/** The `keep` argument of the one load of `url`. */
const keepOf = (image: ReturnType<typeof vi.fn>, url: string): unknown => {
  const loads = image.mock.calls.filter((c) => c[0] === url);
  expect(loads, url).toHaveLength(1);
  return loads[0]![1];
};

describe('which pictures are kept on the PC (D432)', () => {
  it('a visible card keeps its photo, background and certificate preview', async () => {
    const { image } = await open('receptionist', {});
    expect(keepOf(image, 'https://s/photo-small')).toBe(true);
    expect(keepOf(image, 'https://s/background')).toBe(true);
    expect(keepOf(image, 'https://s/cert-preview')).toBe(true);
  });

  it('the branch background and the gallery pictures are kept', async () => {
    const { image } = await open('receptionist', {});
    expect(keepOf(image, 'https://s/branch-background')).toBe(true);
    expect(keepOf(image, 'https://s/gallery-small')).toBe(true);
  });

  it('a hidden photo and a picture on a hidden card are loaded with keep false', async () => {
    const hiddenCard = await open('manager', { hidden: true });
    expect(keepOf(hiddenCard.image, 'https://s/photo-small')).toBe(false);
    expect(keepOf(hiddenCard.image, 'https://s/background')).toBe(false);
    expect(keepOf(hiddenCard.image, 'https://s/cert-preview')).toBe(false);
    cleanup();
    clearImageCache();

    const hiddenPhoto = await open('manager', { photo_hidden: true });
    expect(keepOf(hiddenPhoto.image, 'https://s/photo-small')).toBe(false);
    expect(keepOf(hiddenPhoto.image, 'https://s/background')).toBe(true);
    expect(keepOf(hiddenPhoto.image, 'https://s/cert-preview')).toBe(true);
    cleanup();
    clearImageCache();

    const hiddenBackground = await open('manager', { background_hidden: true });
    expect(keepOf(hiddenBackground.image, 'https://s/background')).toBe(false);
    expect(keepOf(hiddenBackground.image, 'https://s/photo-small')).toBe(true);
    cleanup();
    clearImageCache();

    const hiddenCertificate = await open('manager', { certificates: [certificate({ hidden: true })] });
    expect(keepOf(hiddenCertificate.image, 'https://s/cert-preview')).toBe(false);
    expect(keepOf(hiddenCertificate.image, 'https://s/photo-small')).toBe(true);
  });

  it('a team-list avatar is kept, unless its row is marked hidden or has a hidden photo', async () => {
    const row = (over: Partial<TeamMember>): TeamMember[] => [{ ...TEAM[0]!, ...over }];
    const normal = await open('manager', {}, row({}));
    expect(keepOf(normal.image, 'https://s/team-small')).toBe(true);
    cleanup();
    clearImageCache();
    const unmarked = await open('manager', {}, row({ hidden: false, photo_hidden: false }));
    expect(keepOf(unmarked.image, 'https://s/team-small')).toBe(true);
    cleanup();
    clearImageCache();
    const hiddenCard = await open('manager', {}, row({ hidden: true }));
    expect(keepOf(hiddenCard.image, 'https://s/team-small')).toBe(false);
    cleanup();
    clearImageCache();
    const hiddenPhoto = await open('manager', {}, row({ photo_hidden: true }));
    expect(keepOf(hiddenPhoto.image, 'https://s/team-small')).toBe(false);
  });
});
