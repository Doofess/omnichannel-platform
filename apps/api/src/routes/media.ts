import { randomUUID } from 'node:crypto';
import { MEDIA_CONTENT_TYPES, UploadBody } from '@omni/api-contract';
import { DomainError, checkSmallUpload, checkUploadRequest, smallPurposeOf, type MediaPurpose, ROLE, STAFF_ROLES } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { jsonObject, parseBody } from '../http/body.js';
import { runIdempotent } from '../ops/idempotency.js';
import { hasPermission, mayManageCards } from '../auth/permissions.js';
import type { ActingRole } from '../db/client.js';

// Signed upload URLs for profile and branch-page files (plan 16, Task 3; D229, D230). The route only reserves the file: a
// pending row and a URL to PUT the bytes to. Nothing is trusted until verifyUpload/attachMedia look at the object.

const BRANCH_PURPOSES: readonly MediaPurpose[] = ['branch_background', 'branch_gallery'];
const STAFF: ReadonlySet<string> = new Set(STAFF_ROLES);
/**
 * Card files. Every staff acting role may reserve a photo or a certificate file for its own card (ruling 7 of the
 * first-sign-in plan); the background stays with the trainer, the consultant and the manager family, as before. Whose card a
 * file ends up on is decided when the card is saved (cards/save.ts: the owner, or a manager with a reason).
 */
const OWN_CARD_PURPOSES: readonly MediaPurpose[] = ['staff_photo', 'certificate_file', 'certificate_preview'];
const mayUploadCardFile = (role: ActingRole, purpose: MediaPurpose): boolean =>
  OWN_CARD_PURPOSES.includes(purpose)
    ? STAFF.has(role)
    : role === ROLE.trainer || role === ROLE.consultant || mayManageCards(role);

export function mediaRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/branches/:branch_id/media-uploads', async (c) => {
    const actor = c.get('actor');
    const raw = await jsonObject(c);
    // A type outside JPEG, PNG and PDF is a media problem, not a malformed body.
    const declared = raw['content_type'];
    if (typeof declared === 'string' && !(MEDIA_CONTENT_TYPES as readonly string[]).includes(declared)) {
      throw new DomainError('MEDIA_INVALID');
    }
    // Same for the small version (D429): only a JPEG is a small version.
    const rawSmall = raw['small'];
    if (typeof rawSmall === 'object' && rawSmall !== null && !Array.isArray(rawSmall)) {
      const smallType = (rawSmall as Record<string, unknown>)['content_type'];
      if (typeof smallType === 'string' && smallType !== 'image/jpeg') throw new DomainError('MEDIA_INVALID');
    }
    const body = parseBody(raw, UploadBody);

    // Branch page files are the manager's; card files are staff's own (or a manager's); a member photo is the acting role
    // member's alone and a member reserves nothing else (the insert policy would let staff reserve a member photo).
    const allowed =
      body.purpose === 'member_photo'
        ? actor.role === ROLE.member
        : actor.role === ROLE.member
          ? false
          : BRANCH_PURPOSES.includes(body.purpose)
            ? hasPermission(actor.role, 'branch.hours_and_info')
            : mayUploadCardFile(actor.role, body.purpose);
    if (!allowed) throw new DomainError('FORBIDDEN');
    if (!checkUploadRequest(body.purpose, body.content_type, body.byte_size).ok) throw new DomainError('MEDIA_INVALID');
    // A small version belongs to the four picture purposes only, and is a JPEG of 1..262,144 bytes.
    const smallPurpose = smallPurposeOf(body.purpose);
    if (body.small !== undefined && (smallPurpose === null || !checkSmallUpload(body.purpose, body.small.content_type, body.small.byte_size).ok)) {
      throw new DomainError('MEDIA_INVALID');
    }

    const orgId = actor.orgId;
    const branchId = actor.branchId;
    if (orgId === undefined || branchId === undefined) throw new DomainError('FORBIDDEN');

    return runIdempotent(c, 'media.upload', body, async (tx) => {
      // The writer is a staff member with a write grant or, for a member photo, a member of the branch.
      const writer = await tx.execute<{ ok: boolean | null }>(
        body.purpose === 'member_photo'
          ? sql`select (app.actor_member_id() is not null) as ok`
          : sql`select app.actor_is_staff(true) as ok`,
      );
      if (writer[0]?.ok !== true) throw new DomainError('FORBIDDEN');

      // With a small version the small row goes in first, so the main row can point at it (D429).
      let smallId: string | null = null;
      let smallPath: string | null = null;
      if (body.small !== undefined && smallPurpose !== null) {
        smallId = randomUUID();
        smallPath = `${orgId}/${branchId}/${smallPurpose}/${smallId}`;
        await tx.execute(sql`
          insert into app.media_objects
            (id, organization_id, branch_id, purpose, content_type, declared_byte_size, object_path, state,
             uploaded_by_account_id)
          values (${smallId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${smallPurpose}, ${body.small.content_type},
                  ${body.small.byte_size}, ${smallPath}, 'pending', ${actor.accountId}::uuid)`);
      }
      const mediaId = randomUUID();
      const objectPath = `${orgId}/${branchId}/${body.purpose}/${mediaId}`;
      await tx.execute(sql`
        insert into app.media_objects
          (id, organization_id, branch_id, purpose, content_type, declared_byte_size, object_path, state,
           uploaded_by_account_id, small_media_id)
        values (${mediaId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${body.purpose}, ${body.content_type},
                ${body.byte_size}, ${objectPath}, 'pending', ${actor.accountId}::uuid, ${smallId}::uuid)`);
      // A store failure aborts the transaction: no row without a URL, and no main row without its small. The key stays
      // unfinished, so a retry runs again.
      const signed = await deps.store.signUpload(objectPath);
      const signedSmall = smallPath === null ? null : await deps.store.signUpload(smallPath);
      return {
        status: 201,
        data: {
          media_id: mediaId,
          upload_url: signed.url,
          expires_at: signed.expiresAt,
          ...(smallId === null || signedSmall === null
            ? {}
            : { small: { media_id: smallId, upload_url: signedSmall.url, expires_at: signedSmall.expiresAt } }),
        },
      };
    });
  });

  return routes;
}
