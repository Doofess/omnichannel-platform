import type { Certificate, CertificateBody, CertificatePatchBody, StaffCard } from '@omni/api-contract';
import { DomainError, PROFILE_LIMITS } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { retireMedia } from '../media/uploads.js';
import type { ObjectStore } from '../media/store.js';
import { attachAll, audit, authorize, cardOf, ensureCard, lockMedia, prepareMedia, type Prepared } from './save.js';

// Certificates of a staff card (plan 16, Task 4; ruling 5): a file with a preview image, at most 12 live ones, live
// positions 1..n without gaps. Removing sets `removed_at` and retires both files. The database enforces the limit and
// the unique live positions (a deferred constraint, so one transaction may renumber).

type CertificateRow = {
  id: string;
  title: string;
  position: number;
  version: number;
  file_media_id: string;
  preview_media_id: string;
};

/** The two new files of a certificate, checked before the write transaction. */
export async function prepareCertificate(
  tx: Tx,
  actor: ActorContext,
  store: ObjectStore,
  staffId: string,
  body: CertificateBody,
): Promise<Prepared> {
  await authorize(tx, actor, staffId, body.reason);
  return prepareMedia(tx, actor, store, [
    { id: body.file_media_id.toLowerCase(), purpose: 'certificate_file' },
    { id: body.preview_media_id.toLowerCase(), purpose: 'certificate_preview' },
  ]);
}

async function liveCount(tx: Tx, cardId: string): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from app.staff_certificates where card_id = ${cardId}::uuid and removed_at is null`);
  return rows[0]?.n ?? 0;
}

async function lockCertificate(tx: Tx, cardId: string, certificateId: string): Promise<CertificateRow> {
  const rows = await tx.execute<CertificateRow>(sql`
    select id::text as id, title, position, version::int as version, file_media_id::text as file_media_id,
           preview_media_id::text as preview_media_id
    from app.staff_certificates
    where id = ${certificateId}::uuid and card_id = ${cardId}::uuid and removed_at is null
    for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0];
}

/** POST: the new certificate takes position = live count + 1; a staff member without a card gets one. */
export async function addCertificate(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: CertificateBody,
  prepared: Prepared,
  operationId: string,
  store: ObjectStore,
  now: Date,
): Promise<{ certificate: Certificate; card: StaffCard }> {
  const access = await authorize(tx, actor, staffId, body.reason);
  const card = await ensureCard(tx, actor, staffId);
  const count = await liveCount(tx, card.id);
  if (count >= PROFILE_LIMITS.certificatesMax) throw new DomainError('CERTIFICATE_LIMIT');

  const file = { id: body.file_media_id.toLowerCase(), purpose: 'certificate_file' as const };
  const preview = { id: body.preview_media_id.toLowerCase(), purpose: 'certificate_preview' as const };
  await lockMedia(tx, [file.id, preview.id]);
  await attachAll(tx, actor, prepared, [file, preview]);
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into app.staff_certificates
      (organization_id, branch_id, card_id, title, file_media_id, preview_media_id, position)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${card.id}::uuid, ${body.title}, ${file.id}::uuid,
            ${preview.id}::uuid, ${count + 1})
    returning id::text as id`);
  const id = inserted[0]!.id;
  if (!access.isOwner) {
    await audit(tx, actor, access, {
      cardId: card.id,
      action: 'staff_certificate.add',
      after: { certificate_id: id },
      reason: body.reason,
      operationId,
    });
  }
  const full = await cardOf(tx, actor, staffId, store, now);
  const certificate = full.certificates.find((c) => c.id === id);
  if (certificate === undefined) throw new DomainError('STORAGE_UNAVAILABLE'); // its files could not be signed
  return { certificate, card: full };
}

/** PATCH: a new title and/or position; moving shifts the others so live positions stay 1..n. */
export async function patchCertificate(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  certificateId: string,
  body: CertificatePatchBody,
  operationId: string,
  store: ObjectStore,
  now: Date,
): Promise<StaffCard> {
  const access = await authorize(tx, actor, staffId, body.reason);
  const card = await ensureExisting(tx, actor, staffId);
  const cert = await lockCertificate(tx, card, certificateId);
  if (cert.version !== body.expected_version) throw new VersionConflictError(cert.version);

  const n = await liveCount(tx, card);
  if (body.position !== undefined && body.position > n) {
    throw new InvalidRequestError([{ field: 'position', message: `Must be at most ${n}.` }]);
  }
  const changed: string[] = [];
  const set = [];
  if (body.title !== undefined && body.title !== cert.title) {
    set.push(sql`title = ${body.title}`);
    changed.push('title');
  }
  if (body.position !== undefined && body.position !== cert.position) {
    const to = body.position;
    const from = cert.position;
    await tx.execute(
      to < from
        ? sql`update app.staff_certificates set position = position + 1
              where card_id = ${card}::uuid and removed_at is null and id <> ${cert.id}::uuid
                and position >= ${to} and position < ${from}`
        : sql`update app.staff_certificates set position = position - 1
              where card_id = ${card}::uuid and removed_at is null and id <> ${cert.id}::uuid
                and position > ${from} and position <= ${to}`,
    );
    set.push(sql`position = ${to}`);
    changed.push('position');
  }
  if (set.length > 0) {
    await tx.execute(sql`update app.staff_certificates set ${sql.join(set, sql`, `)} where id = ${cert.id}::uuid`);
    if (!access.isOwner) {
      await audit(tx, actor, access, {
        cardId: card,
        action: 'staff_certificate.update',
        after: { certificate_id: cert.id, changed_fields: changed },
        reason: body.reason,
        operationId,
      });
    }
  }
  return cardOf(tx, actor, staffId, store, now);
}

/** POST remove: sets `removed_at`, retires both files and closes the position gap. */
export async function removeCertificate(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  certificateId: string,
  expectedVersion: number,
  reason: string | undefined,
  operationId: string,
  store: ObjectStore,
  now: Date,
): Promise<StaffCard> {
  const access = await authorize(tx, actor, staffId, reason);
  const card = await ensureExisting(tx, actor, staffId);
  const cert = await lockCertificate(tx, card, certificateId);
  if (cert.version !== expectedVersion) throw new VersionConflictError(cert.version);

  await lockMedia(tx, [cert.file_media_id, cert.preview_media_id]);
  await tx.execute(sql`update app.staff_certificates set removed_at = now() where id = ${cert.id}::uuid`);
  await tx.execute(sql`
    update app.staff_certificates set position = position - 1
    where card_id = ${card}::uuid and removed_at is null and position > ${cert.position}`);
  await retireMedia(tx, [cert.file_media_id, cert.preview_media_id]);
  if (!access.isOwner) {
    await audit(tx, actor, access, {
      cardId: card,
      action: 'staff_certificate.remove',
      after: { certificate_id: cert.id },
      reason,
      operationId,
    });
  }
  return cardOf(tx, actor, staffId, store, now);
}

/** The id of the locked card; a staff member with no card has no certificates either. */
async function ensureExisting(tx: Tx, actor: ActorContext, staffId: string): Promise<string> {
  const rows = await tx.execute<{ id: string }>(sql`
    select id::text as id from app.staff_cards
    where staff_id = ${staffId}::uuid and organization_id = ${actor.orgId}::uuid and branch_id = ${actor.branchId}::uuid
    for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0].id;
}
