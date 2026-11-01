import type { Certificate, StaffCard } from '@omni/api-contract';
import { media } from '../branch/fixtures';

export const certificate = (id: string, over: Partial<Certificate> = {}): Certificate => ({
  id,
  title: `תעודה ${id}`,
  file: media(`file-${id}`),
  preview: media(`preview-${id}`),
  position: 1,
  version: 1,
  ...over,
});

export function staffCard(over: Partial<StaffCard> = {}): StaffCard {
  return {
    staff_id: 's1',
    display_name: 'אבי כהן',
    roles: ['trainer', 'consultant'],
    bio: 'מאמן כושר עם ניסיון של עשר שנים.',
    photo: media('photo-1'),
    background: media('bg-1'),
    certificates: [],
    social_links: [],
    phone: null,
    version: 2,
    media_complete: true,
    ...over,
  };
}
