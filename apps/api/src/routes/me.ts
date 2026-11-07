import { PreferencesBody, SignoutBody, SignupProfileBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { jsonObject, optionalJsonObject, parseBody } from '../http/body.js';
import { VersionConflictError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';

interface AccountRow extends Record<string, unknown> {
  id: string;
  version: number;
  language: string;
  form_of_address: string | null;
  phone_ok: boolean | null;
  verified_phone_e164: string | null;
  access_state: string;
}

interface PreferencesRow extends Record<string, unknown> {
  language: string;
  form_of_address: string | null;
  version: number;
  updated_at: string;
}

/**
 * Locks the caller's own account row and compares its version with the one the client saw. A stale version is
 * VERSION_CONFLICT with the current one, so the client can reload and retry.
 */
async function lockAccountVersion(tx: Tx, expected: number): Promise<void> {
  const rows = await tx.execute<{ v: number }>(
    sql`select version::int as v from app.app_accounts where id = app.ctx_account() for update`,
  );
  const current = rows[0]?.v;
  if (current === undefined) throw new DomainError('NOT_FOUND');
  if (current !== expected) throw new VersionConflictError(current);
}

function preferencesData(row: PreferencesRow): Record<string, unknown> {
  const data: Record<string, unknown> = { language: row.language, version: row.version, updated_at: row.updated_at };
  if (row.form_of_address !== null) data['form_of_address'] = row.form_of_address;
  return data;
}

/** The public sign-in configuration: no token, no account, nothing that depends on who asks. */
export function configurationRoutes(deps: Pick<AppDeps, 'env'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/auth/configuration', (c) => {
    const methods = ['google', 'email_password'];
    if (deps.env.APPLE_ENABLED) methods.push('apple');
    return ok(c, { signup_methods: methods, passkey_supported: false, phone_code_digits: 6 });
  });
  return routes;
}

/**
 * The signed-in account's own endpoints (section 5.2). Mounted at /api/v1 behind the auth and acting-role
 * middleware; every statement runs as app_api in the caller's own account context.
 */
export function accountRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/me', async (c) => {
    const actor = c.get('actor');
    const data = await withActor(deps.db, actor, async (tx) => {
      const rows = await tx.execute<AccountRow>(sql`
        select a.id, a.version::int as version, a.preferred_language as language, a.form_of_address,
               a.verified_phone_e164, a.access_state,
               app.account_phone_proven() as phone_ok
        from app.app_accounts a
        where a.id = app.ctx_account()`);
      const account = rows[0];
      if (account === undefined) throw new DomainError('NOT_FOUND');
      const branches = await tx.execute<{ r: unknown[] }>(sql`select app.me_branches() as r`);
      const pin = await tx.execute<{ pin_set: boolean }>(sql`select app.desktop_pin_is_set() as pin_set`);
      // A recovery-locked account may read /me, but app.desk_request_mine() needs a fully live session.
      const desk =
        account.access_state === 'enabled'
          ? await tx.execute<{ r: unknown }>(sql`select app.desk_request_mine() as r`)
          : [];
      const out: Record<string, unknown> = {
        account_id: account.id,
        account_version: account.version,
        language: account.language,
        profile_completion_required: account.form_of_address === null,
        phone_verification_required: account.phone_ok !== true,
        verified_phone_e164: account.verified_phone_e164,
        desk_verification: desk[0]?.r ?? null,
        branches: ((branches[0]?.r ?? []) as Record<string, unknown>[]).map((b) => ({
          ...b,
          staff_step_up_required: false, // naming-guard: allow — remove at the first store release (pre-plan-12 dev builds parse it)
        })),
        capabilities: [],
        passkey_enrollment_available: false,
        pin_set: pin[0]?.pin_set === true,
      };
      if (account.form_of_address !== null) out['form_of_address'] = account.form_of_address;
      return out;
    });
    return ok(c, data);
  });

  routes.put('/me/signup-profile', async (c) => {
    const body = parseBody(await jsonObject(c), SignupProfileBody);
    return runIdempotent(c, 'me.signup_profile', body, async (tx) => {
      await lockAccountVersion(tx, body.expected_version);
      const rows = await tx.execute<PreferencesRow>(sql`
        update app.app_accounts set form_of_address = ${body.form_of_address}
        where id = app.ctx_account()
        returning preferred_language as language, form_of_address, version::int as version, updated_at::text as updated_at`);
      const row = rows[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, data: preferencesData(row) };
    });
  });

  routes.patch('/me/preferences', async (c) => {
    const body = parseBody(await jsonObject(c), PreferencesBody);
    return runIdempotent(c, 'me.preferences', body, async (tx) => {
      await lockAccountVersion(tx, body.expected_version);
      const rows = await tx.execute<PreferencesRow>(sql`
        update app.app_accounts
        set preferred_language = coalesce(${body.language ?? null}::text, preferred_language),
            form_of_address = coalesce(${body.form_of_address ?? null}::text, form_of_address)
        where id = app.ctx_account()
        returning preferred_language as language, form_of_address, version::int as version, updated_at::text as updated_at`);
      const row = rows[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, data: preferencesData(row) };
    });
  });

  routes.post('/auth/signout', async (c) => {
    const body = parseBody(await optionalJsonObject(c), SignoutBody);
    const { sessionId } = c.get('actor');
    // The key is per session: one key used on another session of the account must not replay this sign-out.
    return runIdempotent(
      c,
      `auth.signout:${sessionId}`,
      body,
      async (tx) => {
        let revoked = false;
        if (body.installation_id !== undefined) {
          // Only the caller's own device rows. This runs first because the row policies need a live session.
          const rows = await tx.execute<{ id: string }>(sql`
            update app.device_push_tokens set state = 'revoked', revoked_at = now()
            where account_id = app.ctx_account() and installation_id = ${body.installation_id}::uuid
              and state = 'active'
            returning id`);
          revoked = rows.length > 0;
        }
        return { status: 200, data: { signed_out: true, device_binding_revoked: revoked } };
      },
      {
        // Last, in the same transaction: revokes session_access and deletes the auth.sessions row.
        afterRecord: async (tx) => {
          await tx.execute(sql`select app.sign_out_current_session()`);
        },
      },
    );
  });

  return routes;
}
