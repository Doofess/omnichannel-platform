import { describe, expect, it } from 'vitest';
import { owner, expectSqlState } from './support/db.js';
import { seedBranch, seedOrg } from './support/fixtures.js';
import { randomUUID } from 'node:crypto';

describe('foundation', () => {
  it('app_schema_not_exposed', async () => {
    const [row] = await owner`
      select has_schema_privilege('anon', 'app', 'USAGE') as anon,
             has_schema_privilege('authenticated', 'app', 'USAGE') as authenticated`;
    expect(row).toEqual({ anon: false, authenticated: false });
  });

  it('api_role_is_safe', async () => {
    const [row] = await owner`
      select rolbypassrls, rolcanlogin from pg_roles where rolname = 'app_api'`;
    expect(row).toEqual({ rolbypassrls: false, rolcanlogin: false });
  });

  it('version_trigger', async () => {
    const orgId = await seedOrg();
    await owner`update app.organizations set name = ${'renamed-' + orgId} where id = ${orgId}`;
    const [row] = await owner`
      select version::int as version, updated_at >= created_at as ok
      from app.organizations where id = ${orgId}`;
    expect(row).toEqual({ version: 2, ok: true });
  });

  it('branch_rejects_non_pilot_timezone', async () => {
    const orgId = await seedOrg();
    await expectSqlState(
      owner`insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
            values (${randomUUID()}, ${orgId}, 'x', 'Europe/Berlin', '+972500000001')`,
      '23514',
    );
  });

  it('branch_whatsapp_must_be_e164', async () => {
    const orgId = await seedOrg();
    await expectSqlState(
      owner`insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
            values (${randomUUID()}, ${orgId}, 'x', 'Asia/Jerusalem', '0500000001')`,
      '23514',
    );
  });

  it('anchor_must_be_sunday', async () => {
    const b = await seedBranch();
    await expectSqlState(
      owner`update app.branch_pilot_settings set consultant_anchor_sunday = '2026-11-02'
            where organization_id = ${b.orgId} and branch_id = ${b.branchId}`,
      '23514',
    );
    await owner`update app.branch_pilot_settings set consultant_anchor_sunday = '2026-11-01'
                where organization_id = ${b.orgId} and branch_id = ${b.branchId}`;
  });
});
