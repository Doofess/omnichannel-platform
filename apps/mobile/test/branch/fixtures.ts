import type { BranchInfo, HoursDay, MediaRef } from '@omni/api-contract';

export const media = (id: string): MediaRef => ({
  media_id: id,
  url: `https://signed.test/${id}?sig=1`,
  expires_at: '2026-10-25T10:00:00Z',
  content_type: 'image/jpeg',
  byte_size: 100,
});

const WINDOWS: [string, string][][] = [
  [['06:00', '23:00']],
  [['06:00', '23:00']],
  [['06:00', '23:00']],
  [['06:00', '23:00']],
  [['06:00', '23:00']],
  [['07:00', '17:00']],
  [
    ['08:00', '13:00'],
    ['17:00', '22:00'],
  ],
];

/** Fourteen days from Sunday 2026-03-22. */
export function hoursDays(overrides: Record<number, Partial<HoursDay>> = {}): HoursDay[] {
  return Array.from({ length: 14 }, (_v, i) => {
    const day = new Date(Date.UTC(2026, 2, 22 + i));
    const weekday = i % 7;
    return {
      local_date: day.toISOString().slice(0, 10),
      weekday,
      closed: false,
      special: false,
      windows: WINDOWS[weekday]!.map(([a, b]) => ({ local_start: a, local_end: b })),
      ...overrides[i],
    };
  });
}

export function branchInfo(over: Partial<BranchInfo> = {}): BranchInfo {
  return {
    branch_id: '11111111-1111-4111-8111-111111111111',
    name_he: 'סניף לנדמרק',
    name_en: 'Landmark TLV',
    address_he: 'רחוב הדוגמה 1, תל אביב',
    address_en: '1 Example St, Tel Aviv',
    location: { lat: 32.07, lng: 34.78, google_place_id: null },
    map_links: {
      google: 'https://maps.example.test/g',
      waze: 'https://waze.example.test/w',
      apple: 'https://maps.apple.example.test/a',
    },
    phones: {
      reception: { e164: '+972500000001', tel_url: 'tel:+972500000001' },
      customer_service: { e164: '+972500000002', tel_url: 'tel:+972500000002' },
      whatsapp: { e164: '+972500000003', tel_url: 'tel:+972500000003' },
    },
    whatsapp_url: 'https://wa.me/972500000003',
    background: media('bg-1'),
    gallery: [media('g-1'), media('g-2'), media('g-3')],
    hours: { timezone: 'Asia/Jerusalem', days: hoursDays() },
    version: 1,
    media_complete: true,
    ...over,
  };
}
