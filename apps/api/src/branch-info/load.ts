import type { BranchInfo, HoursDay } from '@omni/api-contract';
import {
  PILOT_TIME_ZONE,
  effectiveWindows,
  mapLinks,
  weekdaySun0,
  whatsappUrl,
  type RegularHoursRow,
  type SpecialDate,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import { toMediaRefs, type MediaReadRow } from '../media/sign.js';
import type { ObjectStore } from '../media/store.js';

// Reading the branch information page (plan 16, Task 5; D208, rulings 6-9). Everything comes from the SECURITY DEFINER
// functions app.public_branches(), public_branch_info() and public_branch_hours(): they return the page's fields only
// (no staff names, no internal special-date reason) and work with no actor at all. As with cards, a read is two steps so
// a store call does not hold a transaction open: `readBranchInfo` (database) then `renderBranchInfo` (signing).

const DAYS = 14;

export interface BranchListItem {
  branch_id: string;
  name_he: string;
  name_en: string;
}

export async function readBranchList(tx: Tx): Promise<BranchListItem[]> {
  const rows = await tx.execute<{ branch_id: string; name_he: string; name_en: string | null }>(
    sql`select branch_id::text as branch_id, name_he, name_en from app.public_branches()`,
  );
  // the English name is optional on the branch; the page always has one string for it
  return rows.map((r) => ({ branch_id: r.branch_id, name_he: r.name_he, name_en: r.name_en ?? r.name_he }));
}

type InfoRow = {
  branch_id: string;
  name_he: string;
  name_en: string | null;
  address_he: string;
  address_en: string;
  latitude: string | number | null;
  longitude: string | number | null;
  google_place_id: string | null;
  customer_service_phone_e164: string | null;
  whatsapp_phone_e164: string | null;
  background_media_id: string | null;
  background_object_path: string | null;
  background_content_type: string | null;
  background_byte_size: number | string | null;
  gallery: GalleryItem[] | string;
  version: number | string;
  /** D429: null unless the small version is attached. Absent in operation rows stored before D429. */
  background_small_object_path?: string | null;
};

type GalleryItem = {
  id: string;
  object_path: string;
  content_type: string;
  byte_size: number | string;
  /** D429: absent in operation rows stored before D429. */
  small_object_path?: string | null;
};

export interface BranchInfoData {
  info: InfoRow;
  sunday: Temporal.PlainDate;
  regular: RegularHoursRow[];
  specials: SpecialDate[];
}

/** `BranchInfoData` as JSON: what a write stores in its operation row; the response is rendered from it later. */
export interface StoredBranchInfo {
  info: InfoRow;
  sunday: string;
  regular: { weekday: number; start: string; end: string }[];
  specials: { date: string; closed: boolean; windows: { start: string; end: string }[] }[];
}

export function freezeBranchInfo(data: BranchInfoData): StoredBranchInfo {
  return {
    info: data.info,
    sunday: data.sunday.toString(),
    regular: data.regular.map((r) => ({ weekday: r.weekday, start: r.start.toString(), end: r.end.toString() })),
    specials: data.specials.map((x) => ({
      date: x.date.toString(),
      closed: x.closed,
      windows: x.windows.map((w) => ({ start: w.start.toString(), end: w.end.toString() })),
    })),
  };
}

export function thawBranchInfo(stored: StoredBranchInfo): BranchInfoData {
  return {
    info: stored.info,
    sunday: Temporal.PlainDate.from(stored.sunday),
    regular: stored.regular.map((r) => ({
      weekday: r.weekday,
      start: Temporal.PlainTime.from(r.start),
      end: Temporal.PlainTime.from(r.end),
    })),
    specials: stored.specials.map((x) => ({
      date: Temporal.PlainDate.from(x.date),
      closed: x.closed,
      windows: x.windows.map((w) => ({ start: Temporal.PlainTime.from(w.start), end: Temporal.PlainTime.from(w.end) })),
    })),
  };
}

/** The Sunday that starts the current Asia/Jerusalem week. */
export function sundayOf(now: Date): Temporal.PlainDate {
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate();
  return today.subtract({ days: weekdaySun0(today) });
}

/** Null for an unknown branch, an inactive one or one without a profile. */
export async function readBranchInfo(tx: Tx, branchId: string, now: Date): Promise<BranchInfoData | null> {
  // The function still returns reception_phone_e164; the column is unused since D411 and is not read here.
  const rows = await tx.execute<InfoRow>(sql`select * from app.public_branch_info(${branchId}::uuid)`);
  const info = rows[0];
  if (info === undefined) return null;
  const sunday = sundayOf(now);
  const last = sunday.add({ days: DAYS - 1 });
  const hours = await tx.execute<{
    kind: string;
    weekday: number;
    d: string | null;
    closed: boolean;
    s: string | null;
    e: string | null;
  }>(sql`
    select kind, weekday::int as weekday, local_date::text as d, closed, local_start::text as s, local_end::text as e
    from app.public_branch_hours(${branchId}::uuid, ${sunday.toString()}::date, ${last.toString()}::date)`);

  const regular: RegularHoursRow[] = [];
  const specialByDate = new Map<string, SpecialDate>();
  for (const h of hours) {
    if (h.kind === 'regular') {
      if (h.s !== null && h.e !== null) {
        regular.push({ weekday: h.weekday, start: Temporal.PlainTime.from(h.s), end: Temporal.PlainTime.from(h.e) });
      }
      continue;
    }
    if (h.d === null) continue;
    const entry = specialByDate.get(h.d) ?? { date: Temporal.PlainDate.from(h.d), closed: false, windows: [] };
    if (h.closed) entry.closed = true;
    if (h.s !== null && h.e !== null) {
      entry.windows.push({ start: Temporal.PlainTime.from(h.s), end: Temporal.PlainTime.from(h.e) });
    }
    specialByDate.set(h.d, entry);
  }
  return { info, sunday, regular, specials: [...specialByDate.values()] };
}

const phone = (e164: string | null): { e164: string; tel_url: string } | null =>
  e164 === null ? null : { e164, tel_url: `tel:${e164}` };

const minutes = (t: Temporal.PlainTime): string => t.toString({ smallestUnit: 'minute' });

/** Fourteen days from the Sunday of the current week (ruling 8). */
export function hoursDays(data: Pick<BranchInfoData, 'sunday' | 'regular' | 'specials'>): HoursDay[] {
  return Array.from({ length: DAYS }, (_, i) => {
    const date = data.sunday.add({ days: i });
    const windows = effectiveWindows(date, data.regular, data.specials);
    return {
      local_date: date.toString(),
      weekday: weekdaySun0(date),
      closed: windows.length === 0,
      windows: windows.map((w) => ({ local_start: minutes(w.start), local_end: minutes(w.end) })),
      special: data.specials.some((s) => s.date.equals(date)),
    };
  });
}

/** The page, with signed read links for the background and gallery. A file whose link cannot be made is left out. */
export async function renderBranchInfo(store: ObjectStore, data: BranchInfoData, now: Date): Promise<BranchInfo> {
  const r = data.info;
  const gallery = (typeof r.gallery === 'string' ? JSON.parse(r.gallery) : r.gallery) as GalleryItem[];
  const files: MediaReadRow[] = gallery.map((g) => ({
    id: g.id,
    object_path: g.object_path,
    content_type: g.content_type,
    byte_size: Number(g.byte_size),
    small_object_path: g.small_object_path ?? null,
  }));
  if (r.background_media_id !== null && r.background_object_path !== null && r.background_content_type !== null) {
    files.push({
      id: r.background_media_id,
      object_path: r.background_object_path,
      content_type: r.background_content_type,
      byte_size: Number(r.background_byte_size ?? 0),
      small_object_path: r.background_small_object_path ?? null,
    });
  }
  const { refs, complete } = await toMediaRefs(store, files, now);

  const hasPin = r.latitude !== null && r.longitude !== null;
  const lat = hasPin ? Number(r.latitude) : 0;
  const lng = hasPin ? Number(r.longitude) : 0;
  return {
    branch_id: r.branch_id,
    name_he: r.name_he,
    name_en: r.name_en ?? r.name_he,
    address_he: r.address_he,
    address_en: r.address_en,
    location: hasPin ? { lat, lng, google_place_id: r.google_place_id } : null,
    map_links: hasPin ? mapLinks({ lat, lng, placeId: r.google_place_id, label: r.name_he }) : null,
    phones: {
      customer_service: phone(r.customer_service_phone_e164),
      whatsapp: phone(r.whatsapp_phone_e164),
    },
    whatsapp_url: r.whatsapp_phone_e164 === null ? null : whatsappUrl(r.whatsapp_phone_e164),
    background: r.background_media_id === null ? null : (refs.get(r.background_media_id) ?? null),
    gallery: gallery.flatMap((g) => {
      const ref = refs.get(g.id);
      return ref === undefined ? [] : [ref];
    }),
    hours: { timezone: PILOT_TIME_ZONE as 'Asia/Jerusalem', days: hoursDays(data) },
    version: Number(r.version),
    media_complete: complete,
  };
}
