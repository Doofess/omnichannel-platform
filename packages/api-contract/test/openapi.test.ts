import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../src/openapi/manifest.js';
import { buildOpenApi } from '../src/openapi/build.js';
import { MyColoursResponseSchema } from '../src/colours.js';
import { STAFF_ROLES } from '@omni/booking-domain';
import { z } from 'zod';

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
  it('the OpenAPI document names no old sign-in path or schema', () => {
    for (const path of Object.keys(doc.paths)) {
      expect(path.startsWith('/auth/phone-challenges'), path).toBe(false);
      expect(path.startsWith('/auth/desk-verification'), path).toBe(false);
    }
    for (const name of ['PhoneVerified', 'MeDeskOpen', 'MeDeskVerification']) {
      expect(doc.components.schemas[name], name).toBeUndefined();
    }
    expect(doc.components.schemas.AuthConfiguration.properties.signup_methods).toBeUndefined();
  });
  it('Me requires pin_set and verified_phone_e164 and has no removed field', () => {
    const { required, properties } = doc.components.schemas.Me;
    expect(required).toContain('verified_phone_e164');
    expect(required).toContain('pin_set');
    expect(required).toContain('account_id');
    for (const name of ['phone_verification_required', 'desk_verification', 'staff_step_up_required']) {
      expect(properties[name], name).toBeUndefined();
    }
  });
  it('the appointment routes are in the document', () => {
    const expected: [string, string, string][] = [
      ['listAppointments', 'get', '/branches/{branch_id}/appointments'],
      ['searchAppointments', 'get', '/branches/{branch_id}/appointment-search'],
      ['calendar', 'get', '/branches/{branch_id}/calendar'],
      ['getAppointment', 'get', '/branches/{branch_id}/appointments/{id}'],
      ['bookAppointment', 'post', '/branches/{branch_id}/appointments'],
      ['moveAppointment', 'post', '/branches/{branch_id}/appointments/{id}/move'],
      ['cancelAppointment', 'post', '/branches/{branch_id}/appointments/{id}/cancel'],
      ['appointmentContact', 'get', '/branches/{branch_id}/appointments/{id}/contact'],
      ['preparedReminder', 'get', '/branches/{branch_id}/appointments/{id}/prepared-whatsapp-reminder'],
      ['appointmentTypes', 'get', '/branches/{branch_id}/appointment-types'],
      ['providers', 'get', '/branches/{branch_id}/providers'],
      ['availability', 'get', '/branches/{branch_id}/availability'],
      ['members', 'get', '/branches/{branch_id}/members'],
      ['getMember', 'get', '/branches/{branch_id}/members/{id}'],
      ['myCard', 'get', '/branches/{branch_id}/me/card'],
      ['team', 'get', '/branches/{branch_id}/team'],
      ['staffCard', 'get', '/branches/{branch_id}/staff/{staff_id}/card'],
      ['publicBranch', 'get', '/public/branches/{branch_id}'],
      ['reserveUpload', 'post', '/branches/{branch_id}/media-uploads'],
      ['saveCard', 'patch', '/branches/{branch_id}/staff/{staff_id}/card'],
      ['addCertificate', 'post', '/branches/{branch_id}/staff/{staff_id}/card/certificates'],
      ['patchCertificate', 'patch', '/branches/{branch_id}/staff/{staff_id}/card/certificates/{certificate_id}'],
      ['removeCertificate', 'post', '/branches/{branch_id}/staff/{staff_id}/card/certificates/{certificate_id}/remove'],
      ['cardVisibility', 'post', '/branches/{branch_id}/staff/{staff_id}/card/visibility'],
      ['saveBranchInfo', 'put', '/branches/{branch_id}/branch-info'],
      ['saveBranchLocation', 'put', '/branches/{branch_id}/branch-info/location'],
      ['saveBranchGallery', 'put', '/branches/{branch_id}/branch-info/gallery'],
    ];
    for (const [operationId, method, path] of expected) {
      expect(doc.paths[path]?.[method]?.operationId, `${method} ${path}`).toBe(operationId);
    }
    const data = (path: string, method: string, status = '200') =>
      doc.paths[path][method].responses[status].content['application/json'].schema.properties.data;
    expect(doc.paths['/branches/{branch_id}/appointments'].post.responses['201']).toBeDefined();
    expect(data('/branches/{branch_id}/me/card', 'get')).toEqual({ $ref: '#/components/schemas/CardEnvelope' });
    expect(data('/public/branches/{branch_id}', 'get')).toEqual({ $ref: '#/components/schemas/BranchEnvelope' });
    const pub = doc.paths['/public/branches/{branch_id}'].get;
    expect(pub.security).toBeUndefined();
    expect(JSON.stringify(pub.parameters)).not.toContain('XActingRole');
    for (const name of [
      'Appointment', 'AppointmentType', 'Provider', 'FreeWindow', 'OfferedStart', 'Availability', 'AppointmentContact',
      'PreparedReminder', 'OverlapConflict', 'Member', 'MemberCredit', 'StaffCard', 'BranchInfo', 'CardEnvelope',
      'BranchEnvelope', 'BookBody', 'MoveBody', 'CancelBody',
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.Availability.properties.offered_starts).toBeDefined();
    expect(doc.components.schemas.Availability.required).not.toContain('offered_starts');
    expect(doc.components.schemas.Appointment.properties.allowed_actions.items['x-open-enum']).toBe(true);
    // A colour key the app does not know yet must still decode (plan 27, review focus 5).
    expect(doc.components.schemas.AppointmentColour.properties.key['x-open-enum']).toBe(true);
  });
  it('the member routes are in the document', () => {
    const B = '/branches/{branch_id}';
    const expected: [string, string, string, string][] = [
      ['registerMember', 'post', `${B}/members`, '201'],
      ['registerMember', 'post', `${B}/members`, '200'], // D500: a hidden card brought back
      ['updateClientNumber', 'patch', `${B}/members/{id}/client-number`, '200'],
      ['updateMemberNames', 'patch', `${B}/members/{id}/names`, '200'],
      ['updateMemberDetails', 'patch', `${B}/members/{id}/details`, '200'],
      ['updateStaffNames', 'patch', `${B}/staff/{id}/names`, '200'],
      ['updateStaffDetails', 'patch', `${B}/staff/{id}/details`, '200'],
      ['setMemberActivity', 'post', `${B}/members/{id}/activity`, '200'],
      ['setMembershipExpiry', 'post', `${B}/members/{id}/membership-expiry`, '200'],
      ['listPackages', 'get', `${B}/members/{id}/packages`, '200'],
      ['createPackage', 'post', `${B}/members/{id}/packages`, '201'],
      ['extendPackageExpiry', 'post', `${B}/members/{id}/packages/{package_id}/extend-expiry`, '200'],
      ['reassignTrainer', 'post', `${B}/members/{id}/trainer-assignments`, '200'],
      ['reassignConsultant', 'post', `${B}/members/{id}/consultant-assignments`, '200'],
      ['getCouple', 'get', `${B}/couples/{id}`, '200'],
      ['unlinkCouple', 'post', `${B}/couples/{id}/unlink`, '200'],
      ['standingSeries', 'get', `${B}/providers/{profile_id}/standing-series`, '200'],
      ['createSeries', 'post', `${B}/providers/{profile_id}/standing-series`, '201'],
      ['changeSeries', 'put', `${B}/providers/{profile_id}/standing-series/{series_id}`, '200'],
      ['stopSeries', 'post', `${B}/providers/{profile_id}/standing-series/{series_id}/stop`, '200'],
    ];
    for (const [operationId, method, path, status] of expected) {
      const op = doc.paths[path]?.[method];
      expect(op?.operationId, `${method} ${path}`).toBe(operationId);
      expect(op.responses[status], `${operationId} ${status}`).toBeDefined();
    }
    for (const name of [
      'Package', 'CreatePackageResult', 'Assignment', 'ReassignResult', 'Couple', 'CouplePartner', 'CoupleResult',
      'StandingSlot',
      'StandingOccurrence', 'StandingSeries', 'SeriesList', 'SeriesWriteResult', 'CreatePackageBody', 'ExtendExpiryBody',
      'ReassignBody', 'ReassignConsultantBody', 'UnlinkCoupleBody', 'CreateSeriesBody', 'ChangeSeriesBody', 'StopSeriesBody',
      'StandingSlotBody',
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.StandingSeries.properties.state['x-open-enum']).toBe(true);
    expect(doc.components.schemas.StandingOccurrenceOutcome['x-open-enum']).toBe(true);
    // The link request flow is closed (plan 33, D321): no route, no schema, no Member field.
    expect(Object.keys(doc.paths).filter((p) => p.includes('couple-requests'))).toEqual([]);
    for (const name of ['CoupleRequest', 'CoupleRequestParty', 'MemberCoupleRequest', 'CoupleRequestAnswered', 'CoupleRequestAnswer',
      'CreateCoupleRequestBody', 'WithdrawCoupleRequestBody', 'DeskAnswerCoupleRequestBody']) {
      expect(doc.components.schemas[name], name).toBeUndefined();
    }
    expect(doc.components.schemas.Member.properties.open_couple_request).toBeUndefined();
  });
  it('the x-acting-role header enum is member plus every staff role', () => {
    expect(doc.components.parameters.XActingRole.schema.enum).toEqual(['member', ...STAFF_ROLES]);
  });
  it('changeDuration is a branch mutation returning Appointment', () => {
    const op = doc.paths['/branches/{branch_id}/appointments/{id}/duration'].patch;
    expect(op.operationId).toBe('changeDuration');
    const names = op.parameters.map((p: any) => p.name ?? p.$ref);
    expect(names).toContain('#/components/parameters/XActingRole');
    expect(names).toContain('#/components/parameters/IdempotencyKey');
    expect(op.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/DurationBody' });
    expect(op.responses['200'].content['application/json'].schema.properties.data).toEqual({
      $ref: '#/components/schemas/Appointment',
    });
  });
  it('colour PUTs have no acting role and a 204 with no content', () => {
    for (const path of ['/me/colours/types/{id}', '/appointments/{id}/my-colour']) {
      const op = doc.paths[path].put;
      expect(JSON.stringify(op.parameters), path).not.toContain('XActingRole');
      expect(JSON.stringify(op.parameters), path).not.toContain('IdempotencyKey');
      expect(op.security).toEqual([{ bearer: [] }]);
      expect(op.responses['204']).toEqual({ description: 'No content' });
      expect(op.responses['200']).toBeUndefined();
      expect(op.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/SetColourBody' });
    }
    const mine = doc.paths['/me/colours'].get.responses['200'].content['application/json'].schema.properties.data;
    expect(mine).toEqual({ $ref: '#/components/schemas/MyColours' });
  });
  it('private colour PUTs have an acting role, no idempotency key and a 204', () => {
    for (const path of ['/branches/{branch_id}/members/{id}/my-colour', '/branches/{branch_id}/couples/{id}/my-colour']) {
      const op = doc.paths[path].put;
      expect(JSON.stringify(op.parameters), path).toContain('XActingRole');
      expect(JSON.stringify(op.parameters), path).not.toContain('IdempotencyKey');
      expect(op.responses['204'], path).toEqual({ description: 'No content' });
      expect(op.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/SetColourBody' });
    }
    expect(doc.paths['/branches/{branch_id}/members/{id}/my-colour'].put.operationId).toBe('setMemberColour');
    expect(doc.paths['/branches/{branch_id}/couples/{id}/my-colour'].put.operationId).toBe('setCoupleColour');
  });
  it('AppointmentColour has inherited and the trainee and couple sources', () => {
    const c = doc.components.schemas.AppointmentColour;
    expect(c.properties.inherited['x-open-enum']).toBe(true);
    expect(c.required).not.toContain('inherited');
    expect(c.properties.source.enum).toEqual(expect.arrayContaining(['appointment', 'trainee', 'couple', 'type', 'default']));
  });
  it('Member.trainee_colour and Member.couple_colour refer to TraineeColour', () => {
    const ref = { $ref: '#/components/schemas/TraineeColour' };
    expect(doc.components.schemas.Member.properties.trainee_colour).toEqual(ref);
    expect(doc.components.schemas.Member.properties.couple_colour).toEqual(ref);
    expect(doc.components.schemas.Member.required ?? []).not.toContain('trainee_colour');
    expect(JSON.stringify(doc.components.schemas.TraineeColour.properties.key)).toContain('"x-open-enum":true');
  });
  it('Appointment.colour and TypeColour.colour share the AppointmentColour component', () => {
    const ref = { $ref: '#/components/schemas/AppointmentColour' };
    expect(doc.components.schemas.Appointment.properties.colour).toEqual(ref);
    expect(doc.components.schemas.TypeColour.properties.colour).toEqual(ref);
    expect(doc.components.schemas.AppointmentColour.properties.key['x-open-enum']).toBe(true);
    expect(doc.components.schemas.MyColours.properties.types.items).toEqual({ $ref: '#/components/schemas/TypeColour' });
  });
  it('SetColourBody.colour_key is nullable', () => {
    const prop = doc.components.schemas.SetColourBody.properties.colour_key;
    expect(JSON.stringify(prop)).toContain('"null"');
    expect(doc.components.schemas.SetColourBody.required).toContain('colour_key');
  });
  it('names the package kind, answer, outcome and booked-future enums', () => {
    const S = doc.components.schemas;
    // The response side is open (an installed app is older than the API, D119); a request keeps the closed enum.
    expect(S.PackageKind).toEqual({ type: 'string', enum: ['personal', 'couples', 'counselling'], 'x-open-enum': true });
    expect(S.PackageKindInput).toEqual({ type: 'string', enum: ['personal', 'couples', 'counselling'] });
    expect(S.Package.properties.kind).toEqual({ $ref: '#/components/schemas/PackageKind' });
    expect(S.CreatePackageBody.properties.kind).toEqual({ $ref: '#/components/schemas/PackageKindInput' });
    expect(S.StandingOccurrenceOutcome).toEqual({ type: 'string', enum: ['booked', 'skipped'], 'x-open-enum': true });
    expect(S.StandingOccurrence.properties.outcome).toEqual({ $ref: '#/components/schemas/StandingOccurrenceOutcome' });
    expect(S.SeriesBookedFuture).toEqual({ type: 'string', enum: ['keep', 'cancel'] });
    for (const body of ['ChangeSeriesBody', 'StopSeriesBody']) {
      expect(S[body].properties.booked_future, body).toEqual({ $ref: '#/components/schemas/SeriesBookedFuture' });
    }
  });
  it('MyColours and TypeColour match the colours route schema', () => {
    // The document widens `kind` and the colour `key`/`source` to open enums; every key, type, format and nullability
    // must equal what the route returns (MyColoursResponseSchema), and the open enums keep the closed values.
    const route: any = z.toJSONSchema(MyColoursResponseSchema, { target: 'draft-2020-12', io: 'output', unrepresentable: 'any' });
    const S = doc.components.schemas;
    const resolve = (n: any): any => (n.$ref ? S[n.$ref.slice(n.$ref.lastIndexOf('/') + 1)] : n);
    const shape = (n: any): any => {
      n = resolve(n);
      if (n.type === 'array') return { array: shape(n.items) };
      if (n.type === 'object') {
        const props: Record<string, any> = {};
        for (const [k, v] of Object.entries<any>(n.properties)) props[k] = shape(v);
        return { object: props, required: [...(n.required ?? [])].sort() };
      }
      return { types: ([] as string[]).concat(n.type).sort(), format: n.format ?? null };
    };
    expect(shape({ $ref: '#/components/schemas/MyColours' })).toEqual(shape(route));
    const docColour = resolve(S.TypeColour.properties.colour);
    const routeColour = route.properties.types.items.properties.colour;
    expect(docColour.properties.key.enum).toEqual(routeColour.properties.key.enum);
    expect(docColour.properties.source.enum).toEqual(routeColour.properties.source.enum);
    expect(docColour.properties.key['x-open-enum']).toBe(true);
    expect(resolve(S.TypeColour.properties.kind)['x-open-enum']).toBe(true);
  });
  it('POST /auth/sign-in/codes lists the Idempotency-Key parameter', () => {
    const refs = doc.paths['/auth/sign-in/codes'].post.parameters.map((p: any) => p.$ref);
    expect(refs).toContain('#/components/parameters/IdempotencyKey');
    expect(doc.paths['/auth/sign-in/codes'].post.security).toBeUndefined();
  });
  it('the committed openapi.json is current', () => {
    const committed = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});
