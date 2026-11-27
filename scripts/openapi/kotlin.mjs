// Generates the Kotlin API models (apps/android/.../api/model/*.kt) from packages/api-contract/openapi.json.
// `node scripts/openapi/kotlin.mjs` writes them; `--check` regenerates into a temp dir and exits 1 on any difference.
// Tuples (prefixItems of one type) become List<T>; an anyOf of object schemas with no shared `state` constant becomes one
// class carrying the union of the members' fields. Problem is hand-written (Json.kt) and is not generated. Open enums become value classes so an unknown wire value
// still decodes; closed enums become enum classes.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SPEC = join(root, 'packages/api-contract/openapi.json');
const OUT = join(root, 'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model');
const SKIP = new Set(['Problem']);
const KEYWORDS = new Set(['as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is', 'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when', 'while']);
const PRIMITIVES = new Set(['string', 'number', 'integer', 'boolean']);
const SECRET_PROPS = new Set(['token', 'access_token', 'refresh_token', 'code']);

const pascal = (s) =>
  s
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('');
const singular = (s) => (s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s);
const refName = (r) => r.slice(r.lastIndexOf('/') + 1);
const upperSnake = (v) => v.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
const ident = (n) => (KEYWORDS.has(n) ? `\`${n}\`` : n);

export function generate(spec) {
  const schemas = spec.components.schemas;
  const names = Object.keys(schemas).filter((n) => !SKIP.has(n));
  // A named string enum is a component of its own; a property refers to it by name (no `parent|prop` name is derived).
  const isEnumComponent = (s) => s.type === 'string' && Array.isArray(s.enum);

  // Pass 1: every enum occurrence, so shared names are decided before any code is emitted.
  const occurrences = []; // { parent, prop, values, open }
  const seen = new Set(); // an object union's members repeat a property: it is one occurrence
  const walkEnums = (schema, parent, prop) => {
    if (!schema || typeof schema !== 'object' || schema.$ref) return;
    if (Array.isArray(schema.enum) && schema.type === 'string' && !seen.has(`${parent}|${prop}`)) {
      seen.add(`${parent}|${prop}`);
      occurrences.push({ parent, prop, values: schema.enum, open: schema['x-open-enum'] === true });
    }
    if (schema.type === 'array' && schema.items) walkEnums(schema.items, parent, singular(prop));
    for (const [p, s] of Object.entries(schema.properties ?? {})) walkEnums(s, `${parent}${pascal(prop)}`, p);
    for (const s of schema.anyOf ?? []) walkEnums(s, parent, prop);
  };
  const mergedUnions = new Map(); // anyOf-of-components schemas -> member names
  const objectUnions = new Map(); // anyOf-of-inline-objects schemas -> the member schemas
  for (const n of names) {
    const s = schemas[n];
    if (isEnumComponent(s)) continue;
    if (s.anyOf && s.anyOf.every((m) => m.$ref)) {
      mergedUnions.set(n, s.anyOf.map((m) => refName(m.$ref)));
      const consts = s.anyOf.map((m) => schemas[refName(m.$ref)].properties?.state?.const).filter((c) => typeof c === 'string');
      occurrences.push({ parent: n, prop: 'state', values: consts, open: true });
      continue;
    }
    if (s.anyOf && s.anyOf.length > 0 && s.anyOf.every((m) => m.type === 'object' && !m.$ref)) {
      objectUnions.set(n, s.anyOf);
      for (const m of s.anyOf) for (const [p, ps] of Object.entries(m.properties ?? {})) walkEnums(ps, n, p);
      continue;
    }
    for (const [p, ps] of Object.entries(s.properties ?? {})) walkEnums(ps, n, p);
  }

  const key = (o) => `${o.parent}|${o.prop}`;
  const byBase = new Map();
  // A request-body enum that would otherwise take (or force a prefix onto) a name an older client already uses.
  const NAME_OVERRIDES = new Map([
    ['CardBodySocialLink|platform', 'SocialPlatformInput'],
    // The colour keys of the three colour objects are one open enum, and `Key` is what the Android app already uses.
    ['AppointmentColour|inherited', 'Key'],
    ['TraineeColour|key', 'Key'],
    // Member and the register response (Member plus `restored`, D500) carry one admission state, and the app uses `AdmissionState`.
    ['Member|admission_state', 'AdmissionState'],
    ['RegisteredMember|admission_state', 'AdmissionState'],
    // The Activity item's `type` (D529) would otherwise be a bare `Type`.
    ['ActivityItem|type', 'ActivityItemType'],
  ]);
  const overridden = new Map();
  for (const o of occurrences) {
    if (NAME_OVERRIDES.has(key(o))) {
      overridden.set(key(o), NAME_OVERRIDES.get(key(o)));
      continue;
    }
    const base = pascal(o.prop);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(o);
  }
  const enumNames = new Map(overridden); // `${parent}|${prop}` -> Kotlin name
  for (const [base, occ] of byBase) {
    const closed = occ.filter((o) => !o.open);
    const open = occ.filter((o) => o.open);
    const closedShared = closed.length > 0 && closed.every((o) => o.values.join() === closed[0].values.join());
    for (const o of closed) enumNames.set(key(o), closedShared ? base : `${pascal(o.parent)}${base}`);
    for (const o of open) enumNames.set(key(o), open.length === 1 && closed.length === 0 ? base : `${pascal(o.parent)}${base}`);
  }

  const files = new Map(); // name -> source
  const header = (body) => {
    const wanted = [
      ['SerialName', 'import kotlinx.serialization.SerialName'],
      ['Serializable', 'import kotlinx.serialization.Serializable'],
      ['JsonElement', 'import kotlinx.serialization.json.JsonElement'],
      ['JsonPrimitive', 'import kotlinx.serialization.json.JsonPrimitive'],
      ['JsonObject', 'import kotlinx.serialization.json.JsonObject'],
    ];
    const imports = wanted.filter(([word]) => new RegExp(`\\b${word}\\b`).test(body)).map(([, line]) => line);
    return `// Generated by scripts/openapi/kotlin.mjs from packages/api-contract/openapi.json. Do not edit.\npackage dev.omni.pilot.api.model\n\n${imports.join('\n')}\n\n`;
  };
  const add = (name, body) => {
    if (files.has(name)) throw new Error(`Kotlin name collision: ${name}`);
    files.set(name, header(body) + body);
  };

  // Where each emitted enum came from, so a second enum under the same name is compared, not skipped.
  const enumSources = new Map();
  const emitEnum = (name, values, open, source) => {
    const seen = enumSources.get(name);
    if (seen) {
      if (seen.open !== open || JSON.stringify(seen.values) !== JSON.stringify(values)) {
        throw new Error(`enum name clash: ${name} from ${seen.source} (${seen.values.join(', ')}) and from ${source} (${values.join(', ')}) differ`);
      }
      return name;
    }
    if (files.has(name)) throw new Error(`Kotlin name collision: ${name} (enum from ${source})`);
    enumSources.set(name, { values, open, source });
    if (open) {
      const consts = values.map((v) => `        val ${upperSnake(v)} = ${name}("${v}")`).join('\n');
      add(
        name,
        `/** Open enum: a value the app does not know yet still decodes and compares unequal to every constant. */\n@JvmInline\n@Serializable\nvalue class ${name}(val value: String) {\n    companion object {\n${consts}\n    }\n}\n`,
      );
    } else {
      // A value that is not an identifier (a media type such as image/jpeg) becomes an UPPER_SNAKE constant.
      const ident = (v) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? v : upperSnake(v));
      const idents = values.map(ident);
      if (new Set(idents).size !== idents.length || idents.some((x) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(x))) {
        throw new Error(`enum values of ${name} do not map to distinct identifiers: ${values.join(', ')}`);
      }
      const entries = values.map((v) => `    @SerialName("${v}") ${ident(v)},`).join('\n');
      add(name, `@Serializable\nenum class ${name} {\n${entries}\n}\n`);
    }
    return name;
  };

  // Returns { type, nullable } for a schema.
  const typeOf = (schema, parent, prop) => {
    if (schema.$ref) return { type: refName(schema.$ref), nullable: false };
    if (Array.isArray(schema.type)) {
      const rest = schema.type.filter((t) => t !== 'null');
      // A union of primitives (a number or a string) reads as the JSON primitive that arrived.
      if (rest.length > 1 && rest.every((t) => PRIMITIVES.has(t))) return { type: 'JsonPrimitive', nullable: schema.type.includes('null') };
      const inner = typeOf({ ...schema, type: rest.length === 1 ? rest[0] : rest }, parent, prop);
      return { type: inner.type, nullable: schema.type.includes('null') };
    }
    if (schema.anyOf) {
      const nonNull = schema.anyOf.filter((m) => m.type !== 'null');
      const hasNull = nonNull.length !== schema.anyOf.length;
      if (nonNull.length === 1) return { type: typeOf(nonNull[0], parent, prop).type, nullable: hasNull };
      if (nonNull.every((m) => !m.$ref && !m.enum && PRIMITIVES.has(m.type))) return { type: 'JsonPrimitive', nullable: hasNull };
      return { type: 'JsonElement', nullable: hasNull };
    }
    if (schema.oneOf) return { type: 'JsonElement', nullable: false };
    if (schema.enum && schema.type === 'string') {
      const name = enumNames.get(`${parent}|${prop}`);
      if (!name) throw new Error(`no enum name for ${parent}.${prop}`);
      return { type: emitEnum(name, schema.enum, schema['x-open-enum'] === true, `${parent}.${prop}`), nullable: false };
    }
    switch (schema.type) {
      case 'string':
        return { type: 'String', nullable: false };
      case 'integer':
        return { type: 'Int', nullable: false };
      case 'number':
        return { type: 'Double', nullable: false };
      case 'boolean':
        return { type: 'Boolean', nullable: false };
      case 'array': {
        if (Array.isArray(schema.prefixItems)) {
          // A tuple of one type reads as a list; mixed tuples are not supported.
          const elems = schema.prefixItems.map((i) => typeOf(i, parent, singular(prop)).type);
          if (elems.length === 0 || !elems.every((e) => e === elems[0])) throw new Error(`${parent}.${prop}: a tuple of mixed types; extend kotlin.mjs`);
          return { type: `List<${elems[0]}>`, nullable: false };
        }
        return { type: `List<${typeOf(schema.items ?? {}, parent, singular(prop)).type}>`, nullable: false };
      }
      case 'object': {
        const props = schema.properties ?? {};
        if (Object.keys(props).length === 0) return { type: 'JsonObject', nullable: false };
        const derived = `${pascal(parent)}${pascal(prop)}`;
        // An inline object named like a component (Appointment.type beside AppointmentType) gets a Ref suffix.
        const name = schemas[derived] ? `${derived}Ref` : derived;
        emitClass(name, schema, derived);
        return { type: name, nullable: false };
      }
      default:
        return { type: 'JsonElement', nullable: false };
    }
  };

  const classSource = (name, fields) => {
    const lines = fields.map((f) => `    val ${ident(f.name)}: ${f.type}${f.nullable ? '?' : ''}${f.optional ? ' = null' : ''},`);
    let body = `@Serializable\ndata class ${name}(\n${lines.join('\n')}\n)`;
    if (fields.some((f) => SECRET_PROPS.has(f.name))) {
      const shown = fields.map((f) => (SECRET_PROPS.has(f.name) ? `${f.name}=<redacted>` : `${f.name}=\${${ident(f.name)}}`));
      body += ` {\n    override fun toString(): String = "${name}(${shown.join(', ')})"\n}`;
    }
    return `${body}\n`;
  };

  function emitClass(name, schema, enumParent = name) {
    const required = new Set(schema.required ?? []);
    const fields = Object.entries(schema.properties ?? {}).map(([p, ps]) => {
      const t = typeOf(ps, enumParent, p);
      const optional = !required.has(p);
      return { name: p, type: t.type, nullable: t.nullable || optional, optional };
    });
    add(name, classSource(name, fields));
  }

  // MeDeskVerification: its members share `state`, so one class carries every union field as optional.
  function emitMerged(name, memberNames) {
    const members = memberNames.map((m) => schemas[m]);
    const order = [];
    for (const m of members) for (const p of Object.keys(m.properties ?? {})) if (!order.includes(p)) order.push(p);
    const fields = order.map((p) => {
      const having = members.filter((m) => m.properties?.[p]);
      const consts = having.map((m) => m.properties[p].const).filter((c) => typeof c === 'string');
      // A discriminator (a constant in every member) is always sent, even when a member gives it a default.
      const discriminator = having.length === members.length && consts.length === members.length;
      const everywhere = discriminator || (having.length === members.length && members.every((m) => (m.required ?? []).includes(p)));
      let type = 'String';
      if (consts.length === having.length && consts.length > 0) type = emitEnum(enumNames.get(`${name}|${p}`), consts, true, `${name}.${p}`);
      return { name: p, type, nullable: !everywhere, optional: !everywhere };
    });
    add(name, classSource(name, fields));
  }

  // A top-level anyOf of object schemas: one class with every member's fields, non-null only where every member requires it.
  function emitObjectUnion(name, members) {
    const order = [];
    for (const m of members) for (const p of Object.keys(m.properties ?? {})) if (!order.includes(p)) order.push(p);
    const fields = order.map((p) => {
      const having = members.filter((m) => m.properties?.[p]);
      if (new Set(having.map((m) => JSON.stringify(m.properties[p]))).size > 1) throw new Error(`${name}.${p}: the members type it differently; extend kotlin.mjs`);
      const t = typeOf(having[0].properties[p], name, p);
      const everywhere = having.length === members.length && members.every((m) => (m.required ?? []).includes(p));
      return { name: p, type: t.type, nullable: t.nullable || !everywhere, optional: !everywhere };
    });
    // Members' optional fields come first, so the required ones close the parameter list (a call names them anyway).
    add(name, classSource(name, [...fields.filter((f) => f.optional), ...fields.filter((f) => !f.optional)]));
  }

  for (const n of names) {
    const s = schemas[n];
    if (isEnumComponent(s)) emitEnum(n, s.enum, s['x-open-enum'] === true, `component ${n}`);
    else if (mergedUnions.has(n)) emitMerged(n, mergedUnions.get(n));
    else if (objectUnions.has(n)) emitObjectUnion(n, objectUnions.get(n));
    else if (s.type === 'object') emitClass(n, s);
    else throw new Error(`schema ${n} is not an object; extend kotlin.mjs`);
  }
  return files;
}

const write = (dir, files) => {
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.kt')) rmSync(join(dir, f));
  for (const [name, src] of files) writeFileSync(join(dir, `${name}.kt`), src);
};

function main() {
  const files = generate(JSON.parse(readFileSync(SPEC, 'utf8')));
  if (process.argv.includes('--check')) {
    const tmp = mkdtempSync(join(tmpdir(), 'kotlin-models-'));
    try {
      write(tmp, files);
      const norm = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
      const list = (d) => (readdirSync(d).length ? readdirSync(d).filter((f) => f.endsWith('.kt')).sort() : []);
      mkdirSync(OUT, { recursive: true });
      const a = list(tmp);
      const b = list(OUT);
      const same = a.length === b.length && a.every((f, i) => f === b[i] && norm(join(tmp, f)) === norm(join(OUT, f)));
      if (!same) {
        console.error('Kotlin models are stale: run `pnpm openapi:kotlin` and commit the result.');
        process.exit(1);
      }
      console.log('Kotlin models are current.');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  } else {
    write(OUT, files);
    console.log(`wrote ${files.size} files`);
  }
}

// Importing this file (the tests do) only exposes `generate`; running it writes or checks the models. Both paths are
// resolved to their real files first, so a symlinked, junctioned or differently spelled argv[1] still runs `--check`
// instead of exiting 0 without checking anything.
const isEntry = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync.native(fileURLToPath(import.meta.url)) === realpathSync.native(process.argv[1]);
  } catch {
    return false;
  }
};
if (isEntry()) main();
