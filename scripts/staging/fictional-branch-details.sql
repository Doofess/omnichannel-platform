-- Staging only (D448): replaces the pilot branch's public details with made-up ones and unlinks its photos.
--
-- Why: the Windows installer is public and holds the staging API host, and that API lists every branch without
-- sign-in (GET /api/v1/public/branches). Whatever this record holds is therefore public.
--
-- Run as the database owner, once, on the STAGING database, after the owner of the project says so. Never on
-- production: there the branch's real details are what members must see. It is safe to run twice.
-- The ids are the ones `packages/branch-setup/src/spec.ts` creates. The phone number is from the range kept for
-- fiction (+1 202 555 01xx), so the WhatsApp button opens a chat with nobody.
-- Opening hours and special dates are left as they are: booking is checked against them, and they hold no name,
-- address or phone. Afterwards `pnpm branch-setup plan` reports `differs` for the organisation name, the branch
-- names, the WhatsApp number and the address on staging. That is expected; branch-setup never changes existing rows.
begin;

do $$
begin
  if not exists (
    select 1 from app.branches
    where id = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c' and organization_id = '4a2a17fc-a4fd-4c79-81e4-c98a60300146'
  ) then
    raise exception 'the pilot branch is not in this database; nothing was changed';
  end if;
end $$;

update app.organizations
   set name = 'Demo Gym'
 where id = '4a2a17fc-a4fd-4c79-81e4-c98a60300146';

update app.branches
   set name_he = 'מכון הדגמה', name_en = 'Demo Gym', whatsapp_phone_e164 = '+12025550123'
 where id = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c';

update app.branch_profiles
   set address_he = 'רחוב הדוגמה 1, עיר הדגמה',
       address_en = '1 Example St, Demo City',
       customer_service_phone_e164 = null,
       reception_phone_e164 = null,
       latitude = null,
       longitude = null,
       google_place_id = null,
       location_verified_at = null,
       location_verified_by_staff_id = null,
       background_media_id = null,
       gallery_media_ids = '{}'
 where branch_id = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c';

commit;

-- What the public routes now read. `has_background` must be false and `gallery_photos` 0: the photos are unlinked
-- from the branch page (their files stay in storage, reachable by nobody without a signed link).
select o.name as organisation, b.name_he, b.name_en, b.whatsapp_phone_e164, p.address_he, p.address_en,
       p.latitude, p.longitude, p.google_place_id, p.customer_service_phone_e164, p.reception_phone_e164,
       p.background_media_id is not null as has_background, cardinality(p.gallery_media_ids) as gallery_photos
  from app.branches b
  join app.organizations o on o.id = b.organization_id
  left join app.branch_profiles p on p.branch_id = b.id
 where b.id = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c';
