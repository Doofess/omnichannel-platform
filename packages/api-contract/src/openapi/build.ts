import { STAFF_ROLES } from '@omni/booking-domain';
import { z } from 'zod';
import pkg from '../../package.json' with { type: 'json' };
import { BODY_SCHEMAS, COMPONENT_SCHEMAS, type Route } from './manifest.js';

// Builds the OpenAPI 3.1 document from the route manifest and the zod contract. Nothing here is typed by hand per
// route: the schemas come from the same zod objects the API and the TypeScript clients parse with.

type Json = Record<string, unknown>;

export interface OpenApiDocument {
  openapi: '3.1.0';
  info: { title: string; version: string };
  servers: { url: string }[];
  'x-generated-by': string;
  paths: Record<string, Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  components: {
    schemas: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    parameters: Record<string, Json>;
    responses: Record<string, Json>;
    securitySchemes: Record<string, Json>;
  };
}

const ACTING_ROLES: string[] = ['member', ...STAFF_ROLES];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Rewrites one zod JSON Schema tree in place of a copy: refs, open enums, integer bounds, response strictness. */
function walk(node: unknown, io: 'input' | 'output'): unknown {
  if (Array.isArray(node)) return node.map((n) => walk(n, io));
  if (!isRecord(node)) return node;
  const out: Json = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === '$schema') continue;
    if (k === '$ref' && typeof v === 'string') out[k] = v.replace('#/$defs/', '#/components/schemas/');
    else out[k] = walk(v, io);
  }
  // zod bounds every .int() to the safe-integer range; that is noise in the document.
  if (out.minimum === -MAX_SAFE) delete out.minimum;
  if (out.maximum === MAX_SAFE) delete out.maximum;
  // A client must tolerate new keys in a response (D119); requests stay strict.
  if (io === 'output' && out.additionalProperties === false) delete out.additionalProperties;
  // A response key with a default may be absent on the wire (an older server); a client parses that as the default.
  if (io === 'output' && Array.isArray(out.required) && isRecord(out.properties)) {
    const props = out.properties;
    const required = (out.required as string[]).filter((k) => !(isRecord(props[k]) && 'default' in props[k]));
    if (required.length > 0) out.required = required;
    else delete out.required;
  }
  // z.union([z.enum([...]), z.string()]) is an open enum.
  const any = out.anyOf;
  if (Array.isArray(any) && any.length === 2) {
    const [a, b] = any as [unknown, unknown];
    if (
      isRecord(a) &&
      a.type === 'string' &&
      Array.isArray(a.enum) &&
      isRecord(b) &&
      b.type === 'string' &&
      Object.keys(b).length === 1
    ) {
      const { anyOf: _drop, ...rest } = out;
      void _drop;
      return { ...rest, type: 'string', enum: a.enum, 'x-open-enum': true };
    }
  }
  return out;
}

interface Converted {
  schema: Json;
  defs: Record<string, unknown>;
}

function convert(schema: z.ZodType, io: 'input' | 'output', metadata?: z.core.$ZodRegistry<{ id: string }>): Converted {
  const raw = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    unrepresentable: 'any',
    reused: 'inline',
    ...(metadata && { metadata }),
  }) as Json;
  const { $defs, ...rest } = raw;
  const defs: Record<string, unknown> = {};
  if (isRecord($defs)) for (const [name, def] of Object.entries($defs)) defs[name] = walk(def, io);
  return { schema: walk(rest, io) as Json, defs };
}

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });

export function buildOpenApi(routes: Route[]): OpenApiDocument {
  const registry = z.registry<{ id: string }>();
  const nameOf = new Map<z.ZodType, string>();
  for (const [name, schema] of Object.entries({ ...COMPONENT_SCHEMAS, ...BODY_SCHEMAS })) {
    registry.add(schema, { id: name });
    nameOf.set(schema, name);
  }

  const schemas: Record<string, unknown> = {};
  const merge = (defs: Record<string, unknown>): void => {
    for (const [name, def] of Object.entries(defs)) schemas[name] = def;
  };
  // Every named schema, with whatever it nests, converted as a response (output) type.
  for (const schema of Object.values(COMPONENT_SCHEMAS)) merge(convert(schema, 'output', registry).defs);
  // Request bodies are named components converted as input types (strict, defaults optional).
  for (const schema of Object.values(BODY_SCHEMAS)) merge(convert(schema, 'input', registry).defs);

  const paths: OpenApiDocument['paths'] = {};
  for (const r of routes) {
    const parameters: Json[] = [];
    for (const name of r.pathParams ?? []) {
      parameters.push({ name, in: 'path', required: true, schema: { type: 'string' } });
    }
    if (r.query) {
      const { schema, defs } = convert(r.query, 'input');
      merge(defs);
      const props = isRecord(schema.properties) ? schema.properties : {};
      const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
      for (const [name, prop] of Object.entries(props)) {
        parameters.push({ name, in: 'query', required: required.includes(name), schema: prop });
      }
    }
    if (r.actingRole) parameters.push({ $ref: '#/components/parameters/XActingRole' });
    if (r.idempotent) parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
    parameters.push({ $ref: '#/components/parameters/XRequestId' });

    const resp = r.response;
    const responses: Json = {};
    if (resp.kind === 'none') {
      responses[String(resp.status ?? 204)] = { description: 'No content' };
    } else {
      const name = nameOf.get(resp.schema);
      if (name === undefined) throw new Error(`${r.operationId}: the response schema is not in COMPONENT_SCHEMAS`);
      // 'one' is a single object, 'list' a cursor page, 'array' a bare array with no `page` (`ok(c, rows)`).
      const properties: Json =
        resp.kind === 'one'
          ? { data: ref(name), operation_id: { type: 'string' }, request_id: { type: 'string' } }
          : resp.kind === 'array'
            ? { data: { type: 'array', items: ref(name) }, request_id: { type: 'string' } }
            : { data: { type: 'array', items: ref(name) }, page: ref('Page'), request_id: { type: 'string' } };
      const envelope: Json = {
        type: 'object',
        required: resp.kind === 'list' ? ['data', 'page', 'request_id'] : ['data', 'request_id'],
        properties,
      };
      const success = { description: 'Success', content: { 'application/json': { schema: envelope } } };
      responses[String(resp.status ?? 200)] = success;
      if (resp.alsoStatus !== undefined) responses[String(resp.alsoStatus)] = success;
    }
    responses.default = { $ref: '#/components/responses/Problem' };

    const op: Record<string, unknown> = {
      operationId: r.operationId,
      summary: r.summary,
      ...(r.auth === 'bearer' && { security: [{ bearer: [] }] }),
      parameters,
    };
    if (r.body) {
      const bodyName = nameOf.get(r.body);
      if (bodyName === undefined) throw new Error(`${r.operationId}: the request body is not in BODY_SCHEMAS`);
      op.requestBody = { required: true, content: { 'application/json': { schema: ref(bodyName) } } };
    }
    op.responses = responses;
    (paths[r.path] ??= {})[r.method.toLowerCase()] = op;
  }

  return {
    openapi: '3.1.0',
    info: { title: 'Omni pilot API', version: pkg.version },
    servers: [{ url: '/api/v1' }],
    'x-generated-by': 'scripts/openapi/generate.ts',
    paths,
    components: {
      schemas: Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      parameters: {
        XActingRole: {
          name: 'x-acting-role',
          in: 'header',
          required: true,
          description: 'The role the caller acts as inside the branch.',
          schema: { type: 'string', enum: ACTING_ROLES },
        },
        IdempotencyKey: {
          name: 'idempotency-key',
          in: 'header',
          required: true,
          description: 'One key per user action; a retry of the same action sends the same key.',
          schema: { type: 'string', minLength: 16, maxLength: 128 },
        },
        XRequestId: {
          name: 'x-request-id',
          in: 'header',
          required: false,
          schema: { type: 'string' },
        },
      },
      responses: {
        Problem: {
          description: 'A problem (RFC 9457)',
          content: { 'application/problem+json': { schema: ref('Problem') } },
        },
      },
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    },
  };
}
