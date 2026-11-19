import {
  CardBody,
  CertificateBody,
  CertificateDeleteBody,
  CertificatePatchBody,
  VisibilityBody,
  type StaffCard,
} from '@omni/api-contract';
import { DomainError, normalizeSocialLink, type SocialPlatform, STAFF_ROLES } from '@omni/booking-domain';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { addCertificate, patchCertificate, prepareCertificate, removeCertificate } from '../cards/certificates.js';
import { readCard, readTeam, renderCard, renderTeam, type CardData } from '../cards/load.js';
import { prepareCard, saveCard, setVisibility, type Prepared, type SocialLinks } from '../cards/save.js';
import { mayManageCards } from '../auth/permissions.js';
import { loadViewer } from '../booking/load.js';
import { withActor } from '../db/client.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { LinkInvalidError } from '../http/problem.js';
import { ok, okList } from '../http/respond.js';
import { timed } from '../obs/timing.js';
import { runIdempotent } from '../ops/idempotency.js';
import { nowOf, ts } from './booking-read.js';

// Staff profile cards, certificates, hiding and the team list (plan 16, Task 4; D207, D229-D231; DATA_MODEL_AND_API.md).
// Reading is open to every signed-in actor of the branch; the rules for hiding (ruling 4) are applied in cards/load.ts.

const now = (deps: AppDeps): Date => deps.now?.() ?? new Date();

const STAFF: ReadonlySet<string> = new Set(STAFF_ROLES);

function param(c: Context<AppEnv>, name: string): string {
  const v = c.req.param(name);
  if (v === undefined || !UUID.test(v)) throw new DomainError('NOT_FOUND');
  return v.toLowerCase();
}

/** Each link through its platform rule; the first failures are named by index (`social_links.2.url`). */
function normalizeLinks(links: CardBody['social_links']): SocialLinks | undefined {
  if (links === undefined) return undefined;
  const out: SocialLinks = [];
  const bad: { field: string; message: string }[] = [];
  links.forEach((l, i) => {
    const r = normalizeSocialLink(l.platform as SocialPlatform, l.url);
    if (r.ok) out.push({ platform: l.platform, url: r.url });
    else bad.push({ field: `social_links.${i}.url`, message: `Not an allowed ${l.platform} link.` });
  });
  if (bad.length > 0) throw new LinkInvalidError(bad);
  return out;
}

/** Cards are edited by staff only; the card owner / manager rule is checked inside the transaction. */
function staffOnly(actorRole: string): void {
  if (!STAFF.has(actorRole)) throw new DomainError('FORBIDDEN');
}

export function cardRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/staff/:staff_id/card';

  // Writes store the unsigned card; links are signed after the commit and again on every replay.
  const renderStored = async (stored: { card: CardData }): Promise<{ card: StaffCard }> => ({
    card: await renderCard(deps.store, stored.card, now(deps)),
  });

  routes.get(base, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    const data = await timed('card', () => withActor(deps.db, actor, (tx) => readCard(tx, actor, staffId)));
    if (data === null) throw new DomainError('NOT_FOUND');
    return ok(c, { card: await timed('sign', () => renderCard(deps.store, data, now(deps))) });
  });

  // The caller's own card in the owner view, whatever the acting role (plan 17, ruling 1). An account with no live
  // trainer or consultant grant here has no card: NOT_FOUND, same as a member. Registered before :staff_id routes.
  routes.get('/branches/:branch_id/me/card', async (c) => {
    const actor = c.get('actor');
    const data = await timed('card', () =>
      withActor(deps.db, actor, async (tx) => {
        const staffId = (await loadViewer(tx, actor)).staffId;
        return staffId === null ? null : readCard(tx, actor, staffId);
      }),
    );
    if (data === null) throw new DomainError('NOT_FOUND');
    return ok(c, { card: await timed('sign', () => renderCard(deps.store, data, now(deps))) });
  });

  routes.patch(base, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    staffOnly(actor.role);
    const body = parseBody(await jsonObject(c), CardBody);
    const links = normalizeLinks(body.social_links);
    return runIdempotent<{ card: CardData }, Prepared>(
      c,
      'staff_card.update',
      { staff_id: staffId, ...body },
      async (tx, operationId, prepared) => {
        const card = await saveCard(tx, actor, staffId, body, links, prepared, operationId);
        return { status: 200, data: { card } };
      },
      { prepare: (tx) => prepareCard(tx, actor, deps.store, staffId, body), render: renderStored },
    );
  });

  routes.post(`${base}/certificates`, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    staffOnly(actor.role);
    const body = parseBody(await jsonObject(c), CertificateBody);
    return runIdempotent<{ certificate_id: string; card: CardData }, Prepared>(
      c,
      'staff_certificate.add',
      { staff_id: staffId, ...body },
      async (tx, operationId, prepared) => ({
        status: 201,
        data: await addCertificate(tx, actor, staffId, body, prepared, operationId),
      }),
      {
        prepare: (tx) => prepareCertificate(tx, actor, deps.store, staffId, body),
        render: async (stored) => {
          const { card } = await renderStored(stored);
          const certificate = card.certificates.find((k) => k.id === stored.certificate_id);
          // the certificate is saved but its files cannot be linked now; the same key renders it again later
          if (certificate === undefined) throw new DomainError('STORAGE_UNAVAILABLE');
          return { certificate, card };
        },
      },
    );
  });

  routes.patch(`${base}/certificates/:certificate_id`, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    const certificateId = param(c, 'certificate_id');
    staffOnly(actor.role);
    const body = parseBody(await jsonObject(c), CertificatePatchBody);
    return runIdempotent<{ card: CardData }>(
      c,
      'staff_certificate.update',
      { staff_id: staffId, certificate_id: certificateId, ...body },
      async (tx, operationId) => ({
        status: 200,
        data: { card: await patchCertificate(tx, actor, staffId, certificateId, body, operationId) },
      }),
      { render: renderStored },
    );
  });

  routes.post(`${base}/certificates/:certificate_id/remove`, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    const certificateId = param(c, 'certificate_id');
    staffOnly(actor.role);
    const body = parseBody(await jsonObject(c), CertificateDeleteBody);
    return runIdempotent<{ card: CardData }>(
      c,
      'staff_certificate.remove',
      { staff_id: staffId, certificate_id: certificateId, ...body },
      async (tx, operationId) => ({
        status: 200,
        data: {
          card: await removeCertificate(tx, actor, staffId, certificateId, body.expected_version, body.reason, operationId),
        },
      }),
      { render: renderStored },
    );
  });

  routes.post(`${base}/visibility`, async (c) => {
    const actor = c.get('actor');
    const staffId = param(c, 'staff_id');
    if (!mayManageCards(actor.role)) throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), VisibilityBody);
    return runIdempotent<{ card: CardData }>(
      c,
      'staff_card.visibility',
      { staff_id: staffId, ...body },
      async (tx, operationId) => ({
        status: 200,
        data: { card: await setVisibility(tx, actor, staffId, body, operationId) },
      }),
      { render: renderStored },
    );
  });

  routes.get('/branches/:branch_id/team', async (c) => {
    const actor = c.get('actor');
    const at = now(deps);
    const data = await withActor(deps.db, actor, (tx) => readTeam(tx, actor));
    const items = await renderTeam(deps.store, data, at);
    return okList(c, items, { next_cursor: null, has_more: false, as_of: ts(nowOf(deps)) });
  });

  return routes;
}
