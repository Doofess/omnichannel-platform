import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { okList } from '../http/respond.js';
import { encryptToken, fingerprintToken, parsePushTokenKey } from '../notify/token-crypto.js';
import { runIdempotent } from '../ops/idempotency.js';

// Plan 4, Task 5: device push tokens. A token is encrypted at rest and found by its fingerprint; it is never
// logged, never returned and never part of an error. `token` is a secret field of the idempotency digest, so the
// stored request hash holds a keyed digest of it, not the text.

const EXPO_TOKEN = /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/;
const FINGERPRINT_INDEX = 'device_push_tokens_active_fingerprint_key';
const INSTALLATION_INDEX = 'device_push_tokens_active_installation_key';

const RegisterBody = z.strictObject({
  platform: z.enum(['android', 'ios']),
  transport: z.literal('expo'),
  token: z.string().max(512),
  permission_state: z.enum(['granted', 'denied', 'unknown']),
  expected_version: z.number().int().min(1).optional(),
});
const RevokeBody = z.strictObject({ expected_version: z.number().int().min(1) });

/** A unique violation on either partial index: another active row already holds the token or the slot. */
function isBindingConflict(err: unknown): boolean {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && typeof cur === 'object' && cur !== null; depth += 1) {
    const e = cur as { code?: unknown; constraint_name?: unknown; constraint?: unknown };
    if (e.code === '23505') {
      const name = e.constraint_name ?? e.constraint;
      return name === FINGERPRINT_INDEX || name === INSTALLATION_INDEX;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

interface DeviceRow extends Record<string, unknown> {
  id: string;
  state: string;
  version: number;
}

const hex = (b: Buffer): string => b.toString('hex');

async function registerDevice(
  tx: Tx,
  key: Buffer,
  installation: string,
  body: z.infer<typeof RegisterBody>,
): Promise<{ device_id: string; state: string; version: number }> {
  const sealed = encryptToken(key, body.token);
  const fingerprint = fingerprintToken(key, body.token);

  // The caller's own live row for this installation, locked so a concurrent re-registration waits.
  const own = await tx.execute<DeviceRow>(sql`
    select id, state, version::int as version from app.device_push_tokens
    where account_id = app.ctx_account() and installation_id = ${installation}::uuid
      and transport = ${body.transport} and state = 'active'
    for update`);
  const current = own[0];
  if (body.expected_version !== undefined) {
    if (current === undefined) throw new DomainError('NOT_FOUND');
    if (current.version !== body.expected_version) throw new VersionConflictError(current.version);
  }

  try {
    // Same installation under another account: that account no longer holds the device.
    await tx.execute(sql`select app.transfer_push_token(decode(${hex(fingerprint)}, 'hex'), ${installation}::uuid)`);

    const rows =
      current === undefined
        ? await tx.execute<DeviceRow>(sql`
            insert into app.device_push_tokens
              (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state)
            values (app.ctx_account(), ${installation}::uuid, ${body.platform}, ${body.transport},
                    decode(${hex(sealed)}, 'hex'), decode(${hex(fingerprint)}, 'hex'), ${body.permission_state})
            returning id, state, version::int as version`)
        : await tx.execute<DeviceRow>(sql`
            update app.device_push_tokens
            set platform = ${body.platform}, token_ciphertext = decode(${hex(sealed)}, 'hex'),
                token_fingerprint = decode(${hex(fingerprint)}, 'hex'), permission_state = ${body.permission_state},
                last_seen_at = now()
            where id = ${current.id}::uuid
            returning id, state, version::int as version`);
    const row = rows[0];
    if (row === undefined) throw new DomainError('NOT_FOUND');
    return { device_id: row.id, state: row.state, version: row.version };
  } catch (err) {
    // Another active row holds the token (a different installation, or a concurrent registration): the device is
    // bound elsewhere. Never a 500.
    if (isBindingConflict(err)) throw new DomainError('DEVICE_BINDING_CONFLICT');
    throw err;
  }
}

export function deviceRoutes(deps: Pick<AppDeps, 'db' | 'env'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const key = parsePushTokenKey(deps.env.PUSH_TOKEN_KEY);

  routes.put('/me/devices/:installation_id/push-token', async (c) => {
    const installation = c.req.param('installation_id');
    if (!UUID.test(installation)) {
      throw new InvalidRequestError([{ field: 'installation_id', message: 'Must be a UUID.' }]);
    }
    const body = parseBody(await jsonObject(c), RegisterBody);
    if (!EXPO_TOKEN.test(body.token)) throw new DomainError('PUSH_TOKEN_INVALID');
    return runIdempotent(
      c,
      'me.device_register',
      { installation_id: installation, ...body },
      async (tx) => ({ status: 200, data: await registerDevice(tx, key, installation, body) }),
      { secretFields: ['token'] },
    );
  });

  routes.get('/me/devices', async (c) => {
    const actor = c.get('actor');
    const rows = await withActor(deps.db, actor, (tx) =>
      tx.execute<Record<string, unknown>>(sql`
        select id, installation_id, platform, transport, permission_state, state, last_seen_at::text as last_seen_at,
               created_at::text as created_at, revoked_at::text as revoked_at, version::int as version
        from app.device_push_tokens
        where account_id = app.ctx_account()
        order by created_at, id`),
    );
    return okList(c, rows, { next_cursor: null, has_more: false, as_of: new Date().toISOString() });
  });

  routes.post('/me/devices/:id/revoke', async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
    const body = parseBody(await jsonObject(c), RevokeBody);
    return runIdempotent(c, 'me.device_revoke', { id, ...body }, async (tx) => {
      // RLS shows the caller's own rows only, so another account's device is NOT_FOUND.
      const found = await tx.execute<DeviceRow>(sql`
        select id, state, version::int as version from app.device_push_tokens where id = ${id}::uuid for update`);
      const row = found[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      if (row.version !== body.expected_version) throw new VersionConflictError(row.version);
      if (row.state === 'revoked') return { status: 200, data: { id, state: 'revoked', version: row.version } };
      const updated = await tx.execute<DeviceRow>(sql`
        update app.device_push_tokens set state = 'revoked', revoked_at = now()
        where id = ${id}::uuid returning id, state, version::int as version`);
      const out = updated[0];
      if (out === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, data: { id: out.id, state: out.state, version: out.version } };
    });
  });

  return routes;
}
