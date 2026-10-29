import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../src/openapi/manifest.js';
import { buildOpenApi } from '../src/openapi/build.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = buildOpenApi(ROUTES);

describe('generated OpenAPI document', () => {
  it('is OpenAPI 3.1 with every manifest route once', () => {
    expect(doc.openapi).toBe('3.1.0');
    const ops = Object.entries(doc.paths).flatMap(([p, item]: [string, any]) =>
      Object.keys(item).map((m) => `${m.toUpperCase()} ${p}`),
    );
    expect(ops.sort()).toEqual(ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  });
  it('models the headers: bearer on every auth route, x-acting-role only under /branches, idempotency-key only on mutations', () => {
    for (const r of ROUTES) {
      const op = doc.paths[r.path][r.method.toLowerCase()];
      expect(op.security !== undefined, r.operationId).toBe(r.auth === 'bearer');
      const refs = (op.parameters ?? []).map((p: any) => p.$ref);
      expect(refs.includes('#/components/parameters/XActingRole'), r.operationId).toBe(r.path.startsWith('/branches/'));
      expect(refs.includes('#/components/parameters/IdempotencyKey'), r.operationId).toBe(r.idempotent);
    }
  });
  it('collapses open enums and leaves response schemas open to new keys', () => {
    const me = doc.components.schemas.Me;
    const language = me.properties.language;
    expect(language.enum).toEqual(['he', 'en']);
    expect(language['x-open-enum']).toBeUndefined();
    const admission = doc.components.schemas.MeBranch.properties.admission;
    expect(admission['x-open-enum']).toBe(true);
    expect(admission.enum).toContain('admitted');
    for (const name of ['Me', 'MeBranch', 'Problem', 'Notification']) {
      expect(doc.components.schemas[name].additionalProperties, name).not.toBe(false);
    }
  });
  it('request bodies are named components that forbid unknown keys, and path params are declared', () => {
    const put = doc.paths['/me/devices/{installation_id}/push-token'].put;
    const bodySchema = put.requestBody.content['application/json'].schema;
    expect(bodySchema).toEqual({ $ref: '#/components/schemas/RegisterDeviceBody' });
    expect(doc.components.schemas.RegisterDeviceBody.additionalProperties).toBe(false);
    expect(put.parameters.some((p: any) => p.name === 'installation_id' && p.in === 'path' && p.required)).toBe(true);
    for (const r of ROUTES.filter((x) => x.body)) {
      const s = doc.paths[r.path][r.method.toLowerCase()].requestBody.content['application/json'].schema;
      expect(s.$ref, r.operationId).toMatch(/^#\/components\/schemas\/\w+Body$/);
      const name = s.$ref.split('/').pop();
      expect(doc.components.schemas[name].additionalProperties, name).toBe(false);
    }
  });
  it('MeDeskVerification is a component that Me references (nullable)', () => {
    expect(doc.components.schemas.MeDeskVerification).toBeDefined();
    expect(JSON.stringify(doc.components.schemas.Me.properties.desk_verification)).toContain(
      '#/components/schemas/MeDeskVerification',
    );
  });
  it('response keys with a default are not required (an older server may omit them)', () => {
    const { required } = doc.components.schemas.Me;
    expect(required).not.toContain('desk_verification');
    expect(required).not.toContain('verified_phone_e164');
    expect(required).toContain('account_id');
  });
  it('the committed openapi.json is current', () => {
    const committed = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});
